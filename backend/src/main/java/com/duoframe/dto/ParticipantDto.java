package com.duoframe.dto;

import java.util.List;

import com.duoframe.entity.ParticipantRole;

/**
 * One seat of the room. {@code photoCount} is always visible so both people can follow progress; the photos
 * themselves are only listed when the viewer is allowed to see them ({@code photosVisible}).
 *
 * @param activity live hint from the participant's client: {@code idle}, {@code camera} or {@code review}
 */
public record ParticipantDto(
        ParticipantRole role,
        boolean joined,
        String name,
        boolean online,
        String activity,
        int photoCount,
        boolean submitted,
        boolean photosVisible,
        List<PhotoDto> photos) {

    public static ParticipantDto empty(ParticipantRole role) {
        return new ParticipantDto(role, false, null, false, "idle", 0, false, false, List.of());
    }
}
