package com.duoframe.entity;

import java.util.Optional;

/**
 * Lifecycle of a booth. The status alone decides whose turn it is and which photos are visible to whom.
 */
public enum RoomStatus {
    /** The host is taking their four photos. The guest may or may not have joined yet. */
    HOST_CAPTURING(ParticipantRole.HOST),
    /** The host passed the booth; the guest is taking their four photos. */
    GUEST_CAPTURING(ParticipantRole.GUEST),
    /** Both sessions are complete and the strip can be generated. */
    COMPLETED(null);

    private final ParticipantRole activeRole;

    RoomStatus(ParticipantRole activeRole) {
        this.activeRole = activeRole;
    }

    public Optional<ParticipantRole> activeRole() {
        return Optional.ofNullable(activeRole);
    }

    public boolean isActive(ParticipantRole role) {
        return activeRole == role;
    }

    /**
     * Photo visibility rules: everyone sees their own photos; the guest sees the host's photos once they were
     * passed over; the host sees the guest's photos only when the strip is revealed.
     */
    public boolean photosVisible(ParticipantRole viewer, ParticipantRole owner) {
        if (viewer == owner) {
            return true;
        }
        return switch (owner) {
            case HOST -> this != HOST_CAPTURING;
            case GUEST -> this == COMPLETED;
        };
    }
}
