package com.duoframe.controller;

import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import com.duoframe.config.DuoFrameProperties;
import com.duoframe.dto.RoomStateDto;
import com.duoframe.entity.ParticipantRole;
import com.duoframe.service.ApiException;
import com.duoframe.service.AuthenticatedParticipant;
import com.duoframe.service.PresenceService;
import com.duoframe.service.RoomService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Real-time channel for a room at {@code /ws}.
 *
 * <p>Protocol (JSON text frames):
 * <pre>
 * client → {"type":"hello","room":"K7PQ2M","token":"…"}   must be the first message, within 10 s
 * server → {"type":"state","state":{…}}                     on hello and after every change in the room
 * client → {"type":"ping"}                server → {"type":"pong"}
 * client → {"type":"activity","value":"camera|review|idle"}
 * server → {"type":"error","code":"…","message":"…"}       followed by a close for fatal errors
 * </pre>
 * Close codes 4401/4403/4404/4410 mean "do not reconnect"; anything else means the client should reconnect and
 * send hello again, after which it receives a fresh full snapshot. That is the whole reconnection story: the
 * server is the source of truth and no client state has to be replayed.
 */
@Component
public class RoomWebSocketHandler extends TextWebSocketHandler {

    static final CloseStatus UNAUTHORIZED = new CloseStatus(4401, "unauthorized");
    static final CloseStatus FORBIDDEN = new CloseStatus(4403, "forbidden");
    static final CloseStatus ROOM_NOT_FOUND = new CloseStatus(4404, "room not found");
    static final CloseStatus HELLO_TIMEOUT = new CloseStatus(4408, "hello timeout");
    static final CloseStatus ROOM_CLOSED = new CloseStatus(4410, "room closed");
    static final CloseStatus IDLE = new CloseStatus(4000, "idle");

    private static final Logger log = LoggerFactory.getLogger(RoomWebSocketHandler.class);
    private static final Duration HELLO_TIMEOUT_AFTER = Duration.ofSeconds(10);
    private static final int SEND_TIME_LIMIT_MS = 10_000;
    private static final int SEND_BUFFER_LIMIT = 512 * 1024;

    /** Every open socket, authenticated or not, keyed by socket id. */
    private final Map<String, Socket> sockets = new ConcurrentHashMap<>();

    private final RoomService roomService;
    private final PresenceService presence;
    private final JsonMapper json;
    private final DuoFrameProperties properties;
    private final Clock clock;

    public RoomWebSocketHandler(RoomService roomService, PresenceService presence, JsonMapper json,
                                DuoFrameProperties properties, Clock clock) {
        this.roomService = roomService;
        this.presence = presence;
        this.json = json;
        this.properties = properties;
        this.clock = clock;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        var decorated = new ConcurrentWebSocketSessionDecorator(session, SEND_TIME_LIMIT_MS, SEND_BUFFER_LIMIT);
        sockets.put(session.getId(), new Socket(decorated, clock.instant()));
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        Socket socket = sockets.get(session.getId());
        if (socket == null) {
            return;
        }
        socket.lastSeen = clock.instant();

        JsonNode msg;
        try {
            msg = json.readTree(message.getPayload());
        } catch (RuntimeException e) {
            send(socket, Map.of("type", "error", "code", "BAD_MESSAGE", "message", "Malformed message."));
            return;
        }
        String type = msg.path("type").asString("");

        if (socket.participant == null) {
            if ("hello".equals(type)) {
                hello(socket, msg.path("room").asString(""), msg.path("token").asString(""));
            } else {
                close(socket, UNAUTHORIZED);
            }
            return;
        }

        switch (type) {
            case "ping" -> send(socket, Map.of("type", "pong"));
            case "activity" -> presence.updateActivity(socket.participant.roomCode(), socket.participant.role(),
                    msg.path("value").asString(""));
            case "hello" -> sendState(socket); // re-sync request
            default -> send(socket, Map.of("type", "error", "code", "BAD_MESSAGE", "message", "Unknown type."));
        }
    }

    private void hello(Socket socket, String room, String token) {
        AuthenticatedParticipant participant;
        try {
            participant = roomService.authenticate(room, token);
        } catch (ApiException e) {
            send(socket, Map.of("type", "error", "code", e.getCode(), "message", e.getMessage()));
            close(socket, closeStatusFor(e));
            return;
        }
        socket.participant = participant;
        roomService.markSeen(participant.participantId());
        // Send this socket its snapshot first; the presence change then reaches both participants.
        sendState(socket);
        presence.connected(participant.roomCode(), participant.role(), socket.session.getId());
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        Socket socket = sockets.remove(session.getId());
        if (socket != null && socket.participant != null) {
            AuthenticatedParticipant p = socket.participant;
            presence.disconnected(p.roomCode(), p.role(), session.getId());
            try {
                roomService.markSeen(p.participantId());
            } catch (RuntimeException e) {
                log.debug("Could not record last seen for participant {}", p.participantId(), e);
            }
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.debug("WebSocket transport error on {}: {}", session.getId(), exception.getMessage());
    }

    /** Pushes the given viewer-specific snapshots to every authenticated socket of the room. */
    void broadcast(String roomCode, Map<ParticipantRole, RoomStateDto> snapshots) {
        for (Socket socket : socketsOf(roomCode)) {
            RoomStateDto state = snapshots.get(socket.participant.role());
            if (state != null) {
                send(socket, Map.of("type", "state", "state", state));
            }
        }
    }

    /** Tells every socket of the room that it no longer exists and disconnects them. */
    void closeRoom(String roomCode) {
        for (Socket socket : socketsOf(roomCode)) {
            send(socket, Map.of("type", "error", "code", "ROOM_NOT_FOUND",
                    "message", "This booth has expired."));
            close(socket, ROOM_CLOSED);
        }
    }

    /** Closes sockets that never said hello and sockets that went silent (no ping) for too long. */
    @Scheduled(fixedDelay = 5_000)
    void closeStaleSockets() {
        Instant now = clock.instant();
        for (Socket socket : sockets.values()) {
            if (socket.participant == null && socket.openedAt.plus(HELLO_TIMEOUT_AFTER).isBefore(now)) {
                close(socket, HELLO_TIMEOUT);
            } else if (socket.lastSeen.plus(properties.socketIdleTimeout()).isBefore(now)) {
                close(socket, IDLE);
            }
        }
    }

    private Collection<Socket> socketsOf(String roomCode) {
        return sockets.values().stream()
                .filter(s -> s.participant != null && s.participant.roomCode().equals(roomCode))
                .toList();
    }

    private void sendState(Socket socket) {
        try {
            RoomStateDto state = roomService.state(socket.participant);
            send(socket, Map.of("type", "state", "state", state));
        } catch (ApiException e) {
            send(socket, Map.of("type", "error", "code", e.getCode(), "message", e.getMessage()));
            close(socket, closeStatusFor(e));
        }
    }

    private void send(Socket socket, Object payload) {
        if (!socket.session.isOpen()) {
            return;
        }
        try {
            socket.session.sendMessage(new TextMessage(json.writeValueAsString(payload)));
        } catch (IOException | RuntimeException e) {
            log.debug("Dropping socket {} after failed send: {}", socket.session.getId(), e.getMessage());
            close(socket, CloseStatus.SESSION_NOT_RELIABLE);
        }
    }

    private static void close(Socket socket, CloseStatus status) {
        try {
            socket.session.close(status);
        } catch (IOException | RuntimeException e) {
            // already closed
        }
    }

    private static CloseStatus closeStatusFor(ApiException e) {
        HttpStatus status = e.getStatus();
        if (status == HttpStatus.NOT_FOUND) {
            return ROOM_NOT_FOUND;
        }
        if (status == HttpStatus.FORBIDDEN) {
            return FORBIDDEN;
        }
        if (status == HttpStatus.UNAUTHORIZED) {
            return UNAUTHORIZED;
        }
        return CloseStatus.SERVER_ERROR;
    }

    int openSocketCount() {
        return sockets.size();
    }

    List<ParticipantRole> connectedRoles(String roomCode) {
        return socketsOf(roomCode).stream().map(s -> s.participant.role()).toList();
    }

    private static final class Socket {
        private final WebSocketSession session;
        private final Instant openedAt;
        private volatile Instant lastSeen;
        private volatile AuthenticatedParticipant participant;

        private Socket(WebSocketSession session, Instant openedAt) {
            this.session = session;
            this.openedAt = openedAt;
            this.lastSeen = openedAt;
        }
    }
}
