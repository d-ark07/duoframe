package com.duoframe.dto;

import java.time.Instant;

import com.duoframe.entity.ParticipantRole;
import com.duoframe.entity.RoomStatus;

/**
 * Snapshot of a room as seen by one participant. Snapshots are viewer-specific because photo visibility depends on
 * who is looking. Clients drop snapshots whose {@code revision} is lower than one they already applied.
 */
public record RoomStateDto(
        String code,
        RoomStatus status,
        long revision,
        ParticipantRole you,
        ParticipantRole activeRole,
        int photosPerParticipant,
        ParticipantDto host,
        ParticipantDto guest,
        StripDto strip,
        Instant createdAt,
        Instant completedAt) {
}
