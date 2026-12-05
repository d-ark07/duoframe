package com.duoframe.service;

import java.time.Clock;
import java.time.Instant;
import java.util.List;

import com.duoframe.config.DuoFrameProperties;
import com.duoframe.entity.Room;
import com.duoframe.repository.RoomRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Deletes rooms that have been inactive for longer than {@code duoframe.room-retention}, together with their
 * photo and strip files. Each room is removed in its own transaction, and its files are deleted only after the
 * delete commits.
 */
@Service
public class RoomCleanupService {

    private static final Logger log = LoggerFactory.getLogger(RoomCleanupService.class);

    private final RoomRepository rooms;
    private final FileStorageService storage;
    private final PresenceService presence;
    private final ApplicationEventPublisher events;
    private final DuoFrameProperties properties;
    private final TransactionTemplate tx;
    private final Clock clock;

    public RoomCleanupService(RoomRepository rooms, FileStorageService storage, PresenceService presence,
                              ApplicationEventPublisher events, DuoFrameProperties properties,
                              TransactionTemplate tx, Clock clock) {
        this.rooms = rooms;
        this.storage = storage;
        this.presence = presence;
        this.events = events;
        this.properties = properties;
        this.tx = tx;
        this.clock = clock;
    }

    @Scheduled(initialDelayString = "PT1M", fixedDelayString = "PT15M")
    public void purgeExpiredRooms() {
        Instant cutoff = clock.instant().minus(properties.roomRetention());
        int purged = 0;
        List<Room> batch;
        do {
            batch = rooms.findTop50ByUpdatedAtBefore(cutoff);
            for (Room candidate : batch) {
                if (purge(candidate.getCode(), cutoff)) {
                    purged++;
                }
            }
        } while (batch.size() == 50);
        if (purged > 0) {
            log.info("Purged {} expired room(s)", purged);
        }
    }

    private boolean purge(String code, Instant cutoff) {
        Boolean deleted = tx.execute(status -> {
            Room room = rooms.findByCodeForUpdate(code).orElse(null);
            // Re-check under the lock: the room may have been used again in the meantime.
            if (room == null || !room.getUpdatedAt().isBefore(cutoff)) {
                return false;
            }
            rooms.delete(room);
            rooms.flush();
            TransactionHooks.afterCommit(() -> {
                storage.deleteTree(FileStorageService.roomPrefix(code));
                presence.forget(code);
            });
            events.publishEvent(new RoomChangedEvent(code, RoomChangedEvent.Reason.EXPIRED, null));
            return true;
        });
        return Boolean.TRUE.equals(deleted);
    }
}
