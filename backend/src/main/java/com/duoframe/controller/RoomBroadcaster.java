package com.duoframe.controller;

import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import com.duoframe.dto.RoomStateDto;
import com.duoframe.entity.ParticipantRole;
import com.duoframe.service.RoomChangedEvent;
import com.duoframe.service.RoomService;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Turns committed room changes into WebSocket pushes.
 *
 * <p>Events are handled after the transaction commits, so clients never see uncommitted state. Broadcasting runs
 * on one dedicated thread, which keeps pushes in order. Bursts are coalesced per room: while a broadcast is
 * pending, further events for the same room are merged into it. Each broadcast reads the latest committed state,
 * so the last push always reflects reality.
 */
@Component
public class RoomBroadcaster {

    private static final Logger log = LoggerFactory.getLogger(RoomBroadcaster.class);

    private final RoomService roomService;
    private final RoomWebSocketHandler sockets;
    private final Set<String> pending = ConcurrentHashMap.newKeySet();
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "duoframe-broadcast");
        thread.setDaemon(true);
        return thread;
    });

    public RoomBroadcaster(RoomService roomService, RoomWebSocketHandler sockets) {
        this.roomService = roomService;
        this.sockets = sockets;
    }

    @TransactionalEventListener(fallbackExecution = true)
    public void onRoomChanged(RoomChangedEvent event) {
        String code = event.roomCode();
        if (pending.add(code)) {
            executor.execute(() -> {
                pending.remove(code);
                broadcast(code);
            });
        }
    }

    private void broadcast(String code) {
        try {
            Optional<Map<ParticipantRole, RoomStateDto>> snapshots = roomService.snapshots(code);
            if (snapshots.isPresent()) {
                sockets.broadcast(code, snapshots.get());
            } else {
                sockets.closeRoom(code);
            }
        } catch (RuntimeException e) {
            log.warn("Broadcast for room {} failed", code, e);
        }
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }
}
