package com.duoframe.service;

import java.util.List;

import com.duoframe.dto.ParticipantDto;
import com.duoframe.dto.PhotoDto;
import com.duoframe.dto.RoomStateDto;
import com.duoframe.dto.StripDto;
import com.duoframe.entity.Participant;
import com.duoframe.entity.ParticipantRole;
import com.duoframe.entity.Room;
import com.duoframe.entity.RoomStatus;
import org.springframework.stereotype.Component;

/**
 * Builds the viewer-specific room snapshot. Must be called inside a transaction because it walks lazy
 * associations.
 */
@Component
public class RoomViewMapper {

    private final PresenceService presence;

    public RoomViewMapper(PresenceService presence) {
        this.presence = presence;
    }

    public RoomStateDto toState(Room room, ParticipantRole viewer) {
        return new RoomStateDto(
                room.getCode(),
                room.getStatus(),
                room.getRevision(),
                viewer,
                room.getStatus().activeRole().orElse(null),
                Room.PHOTOS_PER_PARTICIPANT,
                participant(room, ParticipantRole.HOST, viewer),
                participant(room, ParticipantRole.GUEST, viewer),
                strip(room),
                room.getCreatedAt(),
                room.getCompletedAt());
    }

    private ParticipantDto participant(Room room, ParticipantRole role, ParticipantRole viewer) {
        Participant participant = room.participant(role).orElse(null);
        if (participant == null) {
            return ParticipantDto.empty(role);
        }
        boolean visible = room.getStatus().photosVisible(viewer, role);
        List<PhotoDto> photos = visible
                ? participant.getPhotos().stream()
                        .map(p -> new PhotoDto(p.getSlot(), p.getRevision(), "/api/rooms/%s/photos/%s/%d?v=%d"
                                .formatted(room.getCode(), role.pathSegment(), p.getSlot(), p.getRevision())))
                        .toList()
                : List.of();
        return new ParticipantDto(
                role,
                true,
                participant.getDisplayName(),
                presence.isOnline(room.getCode(), role),
                presence.activity(room.getCode(), role),
                participant.photoCount(),
                participant.hasSubmitted(),
                visible,
                photos);
    }

    private StripDto strip(Room room) {
        boolean ready = room.getStatus() == RoomStatus.COMPLETED && room.isStripCurrent();
        String base = "/api/rooms/" + room.getCode() + "/strip/";
        String version = "?v=" + room.getStripRenderedRevision();
        return new StripDto(
                room.getStripTitle(),
                room.getStripDate(),
                room.getStripTheme(),
                room.getStripLayout(),
                room.getStripFilter(),
                room.getSettingsRevision(),
                room.getSettingsUpdatedBy(),
                ready,
                ready ? room.getStripWidth() : null,
                ready ? room.getStripHeight() : null,
                ready ? room.getStripBytes() : null,
                ready ? room.getStripUpdatedAt() : null,
                ready ? base + "png" + version : null,
                ready ? base + "jpeg" + version : null);
    }
}
