package com.duoframe.service;

import com.duoframe.entity.ParticipantRole;

/** The caller of a request, resolved from their bearer token. */
public record AuthenticatedParticipant(long participantId, String roomCode, ParticipantRole role, String name) {
}
