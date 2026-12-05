package com.duoframe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import com.duoframe.entity.Photo;
import com.duoframe.repository.PhotoRepository;
import com.duoframe.service.FileStorageService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * End-to-end REST behaviour of a room: creation, joining, turn order, photo rules, hand-over, visibility, strip
 * storage and downloads, plus authorisation and idempotency.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class RoomFlowIntegrationTest {

    private static final SecureRandom RANDOM = new SecureRandom();

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    PhotoRepository photos;

    @Autowired
    FileStorageService storage;

    @Autowired
    TransactionTemplate tx;

    String hostToken;
    String guestToken;
    String code;

    static String token() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    @BeforeEach
    void createRoom() throws Exception {
        hostToken = token();
        guestToken = token();
        JsonNode created = body(mvc.perform(post("/api/rooms").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"displayName\":\"Asha\",\"token\":\"%s\",\"localDate\":\"2026-12-05\"}".formatted(hostToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("HOST"))
                .andExpect(jsonPath("$.room.status").value("HOST_CAPTURING"))
                .andExpect(jsonPath("$.room.strip.date").value("2026-12-05"))
                .andReturn());
        code = created.get("roomCode").asString();
        assertThat(code).matches("[A-HJ-KM-NP-Z2-9]{6}");
    }

    @Test
    void createIsIdempotentForTheSameToken() throws Exception {
        mvc.perform(post("/api/rooms").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"displayName\":\"Asha\",\"token\":\"%s\"}".formatted(hostToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.roomCode").value(code));
    }

    @Test
    void roomAcceptsExactlyTwoParticipants() throws Exception {
        join(guestToken, "Ben").andExpect(status().isOk()).andExpect(jsonPath("$.role").value("GUEST"));
        // same guest again (retry) → same seat
        join(guestToken, "Ben").andExpect(status().isOk()).andExpect(jsonPath("$.role").value("GUEST"));
        // host opening the invite link gets their own seat back
        join(hostToken, "Asha").andExpect(status().isOk()).andExpect(jsonPath("$.role").value("HOST"));
        // a third person is turned away
        join(token(), "Cy").andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ROOM_FULL"));
        mvc.perform(get("/api/rooms/{c}/invite", code)).andExpect(jsonPath("$.availability").value("FULL"));
    }

    @Test
    void concurrentJoinsNeverExceedTwoParticipants() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Callable<Integer>> attempts = java.util.stream.IntStream.range(0, 6)
                    .<Callable<Integer>>mapToObj(i -> () -> join(token(), "P" + i).andReturn().getResponse().getStatus())
                    .toList();
            List<Integer> statuses = pool.invokeAll(attempts).stream().map(RoomFlowIntegrationTest::await).toList();
            assertThat(statuses.stream().filter(s -> s == 200)).hasSize(1);
            assertThat(statuses.stream().filter(s -> s == 409)).hasSize(5);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void enforcesAuthenticationAndRoomIsolation() throws Exception {
        mvc.perform(get("/api/rooms/{c}", code)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/rooms/{c}", code).header("Authorization", "Bearer " + token()))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/rooms/{c}", "ZZZZZZ").header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isNotFound());

        String otherHost = token();
        mvc.perform(post("/api/rooms").contentType(MediaType.APPLICATION_JSON)
                .content("{\"displayName\":\"Other\",\"token\":\"%s\"}".formatted(otherHost))).andExpect(status().isOk());
        mvc.perform(get("/api/rooms/{c}", code).header("Authorization", "Bearer " + otherHost))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ROOM_ACCESS_DENIED"));
    }

    @Test
    void hostCannotPassBeforeThePartnerJoined() throws Exception {
        for (int slot = 1; slot <= 4; slot++) {
            upload(hostToken, slot, TestImages.jpeg(slot)).andExpect(status().isOk());
        }
        submit(hostToken).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PARTNER_NOT_JOINED"));
    }

    @Test
    void fullSessionFromCaptureToStrip() throws Exception {
        join(guestToken, "Ben").andExpect(status().isOk());

        // Guest can't act during the host's turn.
        upload(guestToken, 1, TestImages.jpeg(1)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("NOT_YOUR_TURN"));
        // Slots fill in order, 1..4 only, images only.
        upload(hostToken, 2, TestImages.jpeg(2)).andExpect(jsonPath("$.code").value("SLOT_OUT_OF_ORDER"));
        upload(hostToken, 5, TestImages.jpeg(5)).andExpect(jsonPath("$.code").value("INVALID_SLOT"));
        mvc.perform(put("/api/rooms/{c}/photos/1", code).header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.IMAGE_JPEG).content("definitely not a jpeg".getBytes()))
                .andExpect(jsonPath("$.code").value("INVALID_IMAGE"));
        submit(hostToken).andExpect(jsonPath("$.code").value("PHOTOS_INCOMPLETE"));

        for (int slot = 1; slot <= 4; slot++) {
            upload(hostToken, slot, TestImages.jpeg(slot)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.host.photoCount").value(slot));
        }
        // Duplicate delivery of the same bytes changes nothing.
        long revision = body(state(hostToken)).get("revision").asLong();
        upload(hostToken, 4, TestImages.jpeg(4)).andExpect(jsonPath("$.revision").value(revision));

        // Retake replaces the slot (still 4 photos), bumps its revision and deletes the old file after commit.
        String oldKey = photoKey("host", 2);
        upload(hostToken, 2, TestImages.jpeg(42)).andExpect(jsonPath("$.host.photoCount").value(4))
                .andExpect(jsonPath("$.host.photos[1].revision").value(2));
        assertThat(storage.exists(oldKey)).isFalse();
        assertThat(storage.exists(photoKey("host", 2))).isTrue();

        // Guest sees progress, not photos.
        state(guestToken).andExpect(jsonPath("$.host.photoCount").value(4))
                .andExpect(jsonPath("$.host.photosVisible").value(false))
                .andExpect(jsonPath("$.host.photos.length()").value(0));
        photo(guestToken, "host", 1).andExpect(status().isForbidden());

        // Pass to partner (idempotent), after which the host is locked.
        submit(hostToken).andExpect(jsonPath("$.status").value("GUEST_CAPTURING"));
        submit(hostToken).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("GUEST_CAPTURING"));
        upload(hostToken, 1, TestImages.jpeg(7)).andExpect(jsonPath("$.code").value("NOT_YOUR_TURN"));

        // Guest now sees the host's photos.
        state(guestToken).andExpect(jsonPath("$.host.photos.length()").value(4));
        photo(guestToken, "host", 1).andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "image/jpeg"));

        for (int slot = 1; slot <= 4; slot++) {
            upload(guestToken, slot, TestImages.jpeg(10 + slot)).andExpect(status().isOk());
        }
        photo(hostToken, "guest", 1).andExpect(status().isForbidden());
        strip(hostToken, 1, TestImages.png(600, 1800, 1)).andExpect(jsonPath("$.code").value("ROOM_NOT_COMPLETED"));

        submit(guestToken).andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.strip.ready").value(false))
                .andExpect(jsonPath("$.strip.settingsUpdatedBy").value("GUEST"));
        photo(hostToken, "guest", 4).andExpect(status().isOk());

        // Strip: settings changes are versioned; stale uploads rejected; first upload per revision wins.
        mvc.perform(get("/api/rooms/{c}/strip/png", code).header("Authorization", "Bearer " + hostToken))
                .andExpect(jsonPath("$.code").value("STRIP_NOT_READY"));
        String settings = "{\"title\":\"Asha & Ben\",\"date\":null,\"theme\":\"SAGE\",\"layout\":\"PAIRS\",\"filter\":\"MONO\"}";
        mvc.perform(put("/api/rooms/{c}/strip/settings", code).header("Authorization", "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON).content(settings))
                .andExpect(jsonPath("$.strip.settingsRevision").value(2))
                .andExpect(jsonPath("$.strip.theme").value("SAGE"))
                .andExpect(jsonPath("$.strip.date").isEmpty())
                .andExpect(jsonPath("$.strip.settingsUpdatedBy").value("HOST"));

        strip(guestToken, 1, TestImages.png(600, 1800, 1)).andExpect(jsonPath("$.code").value("STRIP_OUTDATED"));
        strip(guestToken, 2, TestImages.jpeg(1)).andExpect(jsonPath("$.code").value("INVALID_IMAGE"));
        strip(guestToken, 2, TestImages.png(600, 300, 1)).andExpect(jsonPath("$.code").value("INVALID_IMAGE"));
        strip(hostToken, 2, TestImages.png(600, 1800, 2)).andExpect(jsonPath("$.strip.ready").value(true))
                .andExpect(jsonPath("$.strip.width").value(600))
                .andExpect(jsonPath("$.strip.height").value(1800));
        long afterFirst = body(state(hostToken)).get("revision").asLong();
        strip(guestToken, 2, TestImages.png(600, 1800, 3)).andExpect(jsonPath("$.revision").value(afterFirst));

        MvcResult png = mvc.perform(get("/api/rooms/{c}/strip/png", code).param("download", "true")
                        .header("Authorization", "Bearer " + guestToken))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "image/png"))
                .andExpect(header().string("Content-Disposition",
                        "attachment; filename=\"duoframe-%s.png\"".formatted(code.toLowerCase())))
                .andReturn();
        MvcResult jpeg = mvc.perform(get("/api/rooms/{c}/strip/jpeg", code)
                        .header("Authorization", "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "image/jpeg"))
                .andReturn();
        assertThat(png.getResponse().getContentAsByteArray()).isEqualTo(TestImages.png(600, 1800, 2));
        byte[] jpegBytes = jpeg.getResponse().getContentAsByteArray();
        assertThat(jpegBytes[0] & 0xFF).isEqualTo(0xFF);
        assertThat(jpegBytes[1] & 0xFF).isEqualTo(0xD8);

        // Photos and strip live on disk, not in the database.
        for (Photo p : photos.findAll()) {
            assertThat(Files.isRegularFile(storage.path(p.getStorageKey()))).isTrue();
        }
    }

    // --- helpers -------------------------------------------------------------------------------

    private org.springframework.test.web.servlet.ResultActions join(String token, String name) throws Exception {
        return mvc.perform(post("/api/rooms/{c}/join", code).contentType(MediaType.APPLICATION_JSON)
                .content("{\"displayName\":\"%s\",\"token\":\"%s\"}".formatted(name, token)));
    }

    private org.springframework.test.web.servlet.ResultActions upload(String token, int slot, byte[] image) throws Exception {
        return mvc.perform(put("/api/rooms/{c}/photos/{s}", code, slot).header("Authorization", "Bearer " + token)
                .contentType(MediaType.IMAGE_JPEG).content(image));
    }

    private org.springframework.test.web.servlet.ResultActions submit(String token) throws Exception {
        return mvc.perform(post("/api/rooms/{c}/submit", code).header("Authorization", "Bearer " + token));
    }

    private org.springframework.test.web.servlet.ResultActions state(String token) throws Exception {
        return mvc.perform(get("/api/rooms/{c}", code).header("Authorization", "Bearer " + token));
    }

    private org.springframework.test.web.servlet.ResultActions photo(String token, String role, int slot) throws Exception {
        return mvc.perform(get("/api/rooms/{c}/photos/{r}/{s}", code, role, slot).header("Authorization", "Bearer " + token));
    }

    private org.springframework.test.web.servlet.ResultActions strip(String token, int revision, byte[] png) throws Exception {
        return mvc.perform(put("/api/rooms/{c}/strip", code).param("revision", String.valueOf(revision))
                .header("Authorization", "Bearer " + token).contentType(MediaType.IMAGE_PNG).content(png));
    }

    private String photoKey(String role, int slot) throws Exception {
        String url = body(state(hostToken)).get(role).get("photos").get(slot - 1).get("url").asString();
        return tx.execute(status -> photos.findAll().stream()
                .filter(p -> p.getSlot() == slot && p.getParticipant().getRole().pathSegment().equals(role)
                        && p.getParticipant().getRoom().getCode().equals(code)
                        && url.contains("v=" + p.getRevision()))
                .map(Photo::getStorageKey)
                .findFirst()
                .orElseThrow());
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString());
    }

    private JsonNode body(org.springframework.test.web.servlet.ResultActions actions) throws Exception {
        return body(actions.andReturn());
    }

    private static <T> T await(Future<T> future) {
        try {
            return future.get();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
