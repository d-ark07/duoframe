package com.duoframe.service;

import java.time.Instant;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ScheduledFuture;

import com.duoframe.config.DuoFrameProperties;
import com.duoframe.entity.ParticipantRole;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;

/**
 * In-memory presence: which participants currently have an open socket and what they are doing.
 *
 * <p>A participant whose last socket closes is still reported online for a short grace period. A page reload or a
 * brief network hiccup therefore doesn't make the partner's screen flash "offline". Events are always published
 * outside the monitor, so broadcasting never runs while this lock is held.
 */
@Service
public class PresenceService {

    public static final String IDLE = "idle";
    private static final Set<String> ACTIVITIES = Set.of(IDLE, "camera", "review");

    private final Map<String, Map<ParticipantRole, Entry>> rooms = new HashMap<>();
    private final TaskScheduler scheduler;
    private final ApplicationEventPublisher events;
    private final DuoFrameProperties properties;

    public PresenceService(TaskScheduler scheduler, ApplicationEventPublisher events, DuoFrameProperties properties) {
        this.scheduler = scheduler;
        this.events = events;
        this.properties = properties;
    }

    public void connected(String code, ParticipantRole role, String socketId) {
        boolean becameOnline;
        synchronized (this) {
            Entry entry = rooms.computeIfAbsent(code, c -> new EnumMap<>(ParticipantRole.class))
                    .computeIfAbsent(role, r -> new Entry());
            becameOnline = !entry.isOnline();
            entry.sockets.add(socketId);
            entry.cancelOfflineTimer();
        }
        if (becameOnline) {
            publish(code, RoomChangedEvent.Reason.PRESENCE, role);
        }
    }

    public void disconnected(String code, ParticipantRole role, String socketId) {
        synchronized (this) {
            Entry entry = entry(code, role);
            if (entry == null || !entry.sockets.remove(socketId) || !entry.sockets.isEmpty()) {
                return;
            }
            entry.cancelOfflineTimer();
            entry.offlineTimer = scheduler.schedule(() -> expire(code, role),
                    Instant.now().plus(properties.presenceGrace()));
        }
    }

    public void updateActivity(String code, ParticipantRole role, String activity) {
        if (!ACTIVITIES.contains(activity)) {
            return;
        }
        synchronized (this) {
            Entry entry = entry(code, role);
            if (entry == null || entry.activity.equals(activity)) {
                return;
            }
            entry.activity = activity;
        }
        publish(code, RoomChangedEvent.Reason.ACTIVITY, role);
    }

    public synchronized boolean isOnline(String code, ParticipantRole role) {
        Entry entry = entry(code, role);
        return entry != null && entry.isOnline();
    }

    public synchronized String activity(String code, ParticipantRole role) {
        Entry entry = entry(code, role);
        return entry == null ? IDLE : entry.activity;
    }

    /** Forgets a room entirely (used when it expires). */
    public synchronized void forget(String code) {
        Map<ParticipantRole, Entry> room = rooms.remove(code);
        if (room != null) {
            room.values().forEach(Entry::cancelOfflineTimer);
        }
    }

    private void expire(String code, ParticipantRole role) {
        synchronized (this) {
            Entry entry = entry(code, role);
            if (entry == null || !entry.sockets.isEmpty()) {
                return;
            }
            Map<ParticipantRole, Entry> room = rooms.get(code);
            room.remove(role);
            if (room.isEmpty()) {
                rooms.remove(code);
            }
        }
        publish(code, RoomChangedEvent.Reason.PRESENCE, role);
    }

    private Entry entry(String code, ParticipantRole role) {
        Map<ParticipantRole, Entry> room = rooms.get(code);
        return room == null ? null : room.get(role);
    }

    private void publish(String code, RoomChangedEvent.Reason reason, ParticipantRole role) {
        events.publishEvent(new RoomChangedEvent(code, reason, role));
    }

    private static final class Entry {
        private final Set<String> sockets = new HashSet<>();
        private ScheduledFuture<?> offlineTimer;
        private String activity = IDLE;

        /** Online while a socket is open or while the grace period after the last one is still running. */
        boolean isOnline() {
            return !sockets.isEmpty() || offlineTimer != null;
        }

        void cancelOfflineTimer() {
            if (offlineTimer != null) {
                offlineTimer.cancel(false);
                offlineTimer = null;
            }
        }
    }
}
