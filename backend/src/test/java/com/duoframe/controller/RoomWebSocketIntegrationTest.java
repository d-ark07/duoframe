package com.duoframe.controller;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;

import com.duoframe.TestImages;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Real-time behaviour over an actual WebSocket: authentication, pushes on every change, presence with grace period,
 * and the reconnect story (a new socket gets a full snapshot).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class RoomWebSocketIntegrationTest {

    @LocalServerPort
    int port;

    @Autowired
    JsonMapper json;

    final HttpClient http = HttpClient.newHttpClient();

    @Test
    void synchronisesBothParticipantsInRealTime() throws Exception {
        String hostToken = token();
        String guestToken = token();
        String code = post("/api/rooms", "{\"displayName\":\"Asha\",\"token\":\"%s\"}".formatted(hostToken))
                .get("roomCode").asString();

        Client host = connect(code, hostToken);
        JsonNode first = host.awaitState(s -> s.get("you").asString().equals("HOST"));
        assertThat(first.get("guest").get("joined").asBoolean()).isFalse();
        host.awaitState(s -> s.get("host").get("online").asBoolean());

        post("/api/rooms/" + code + "/join", "{\"displayName\":\"Ben\",\"token\":\"%s\"}".formatted(guestToken));
        host.awaitState(s -> s.get("guest").get("joined").asBoolean());

        Client guest = connect(code, guestToken);
        host.awaitState(s -> s.get("guest").get("online").asBoolean());

        for (int slot = 1; slot <= 4; slot++) {
            int expected = slot;
            putPhoto(code, hostToken, slot);
            JsonNode seen = guest.awaitState(s -> s.get("host").get("photoCount").asInt() == expected);
            assertThat(seen.get("host").get("photos").size()).isZero();
        }

        // Drop the guest's socket: still online during the grace period, then offline.
        guest.socket.sendClose(WebSocket.NORMAL_CLOSURE, "bye").join();
        Thread.sleep(100);
        host.awaitState(s -> !s.get("guest").get("online").asBoolean());

        // Reconnect: a fresh socket gets the complete current state.
        Client guestAgain = connect(code, guestToken);
        JsonNode resumed = guestAgain.awaitState(s -> s.get("you").asString().equals("GUEST"));
        assertThat(resumed.get("host").get("photoCount").asInt()).isEqualTo(4);
        host.awaitState(s -> s.get("guest").get("online").asBoolean());

        // Hand-over is pushed to the guest along with the host's photos.
        HttpResponse<String> submit = http.send(HttpRequest.newBuilder(uri("/api/rooms/" + code + "/submit"))
                .header("Authorization", "Bearer " + hostToken).POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(submit.statusCode()).isEqualTo(200);
        JsonNode turn = guestAgain.awaitState(s -> s.get("status").asString().equals("GUEST_CAPTURING"));
        assertThat(turn.get("activeRole").asString()).isEqualTo("GUEST");
        assertThat(turn.get("host").get("photos").size()).isEqualTo(4);
    }

    @Test
    void rejectsUnknownTokensAndRooms() throws Exception {
        String hostToken = token();
        String code = post("/api/rooms", "{\"displayName\":\"Asha\",\"token\":\"%s\"}".formatted(hostToken))
                .get("roomCode").asString();
        assertThat(connect(code, token()).awaitClose()).isEqualTo(4401);
        assertThat(connect("ZZZZZZ", hostToken).awaitClose()).isEqualTo(4404);
    }

    // --- helpers -------------------------------------------------------------------------------

    static String token() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    URI uri(String path) {
        return URI.create("http://localhost:" + port + path);
    }

    JsonNode post(String path, String body) throws Exception {
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(uri(path))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(res.statusCode()).as(res.body()).isEqualTo(200);
        return json.readTree(res.body());
    }

    void putPhoto(String code, String token, int slot) throws Exception {
        HttpResponse<String> res = http.send(HttpRequest.newBuilder(uri("/api/rooms/" + code + "/photos/" + slot))
                .header("Authorization", "Bearer " + token).header("Content-Type", "image/jpeg")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(TestImages.jpeg(slot))).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(res.statusCode()).as(res.body()).isEqualTo(200);
    }

    Client connect(String code, String token) {
        Client client = new Client();
        client.socket = http.newWebSocketBuilder()
                .header("Origin", "http://localhost:" + port)
                .buildAsync(URI.create("ws://localhost:" + port + "/ws"), client)
                .join();
        client.socket.sendText("{\"type\":\"hello\",\"room\":\"%s\",\"token\":\"%s\"}".formatted(code, token), true).join();
        return client;
    }

    final class Client implements WebSocket.Listener {
        final LinkedBlockingQueue<JsonNode> states = new LinkedBlockingQueue<>();
        final CompletableFuture<Integer> closed = new CompletableFuture<>();
        final StringBuilder buffer = new StringBuilder();
        WebSocket socket;
        JsonNode latest;

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buffer.append(data);
            if (last) {
                JsonNode msg = json.readTree(buffer.toString());
                buffer.setLength(0);
                if ("state".equals(msg.get("type").asString())) {
                    states.add(msg.get("state"));
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            closed.complete(statusCode);
            return null;
        }

        JsonNode awaitState(Predicate<JsonNode> condition) throws InterruptedException {
            long deadline = System.nanoTime() + Duration.ofSeconds(5).toNanos();
            if (latest != null && condition.test(latest)) {
                return latest;
            }
            while (System.nanoTime() < deadline) {
                JsonNode next = states.poll(100, TimeUnit.MILLISECONDS);
                if (next != null) {
                    latest = next;
                    if (condition.test(next)) {
                        return next;
                    }
                }
            }
            throw new AssertionError("Timed out; last state: " + latest);
        }

        int awaitClose() throws Exception {
            return closed.get(5, TimeUnit.SECONDS);
        }
    }
}
