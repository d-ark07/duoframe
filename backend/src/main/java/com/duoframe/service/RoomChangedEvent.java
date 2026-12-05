package com.duoframe.service;

import com.duoframe.entity.ParticipantRole;

/**
 * Published whenever something both participants should see has changed. It is delivered to WebSocket clients
 * only after the surrounding transaction commits.
 *
 * @param actor who caused the change, or {@code null} for system changes
 */
public record RoomChangedEvent(String roomCode, Reason reason, ParticipantRole actor) {

    public enum Reason {
        PARTNER_JOINED,
        PHOTO_SAVED,
        PASSED,
        COMPLETED,
        SETTINGS_CHANGED,
        STRIP_READY,
        PRESENCE,
        ACTIVITY,
        /** The room was deleted by the retention cleanup; connected clients are told and disconnected. */
        EXPIRED
    }
}
