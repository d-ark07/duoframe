package com.duoframe.dto;

import com.duoframe.entity.ParticipantRole;

/** Returned after creating or joining a room. */
public record SessionResponse(String roomCode, ParticipantRole role, RoomStateDto room) {
}
