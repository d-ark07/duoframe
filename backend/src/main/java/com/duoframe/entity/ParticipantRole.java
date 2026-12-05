package com.duoframe.entity;

import java.util.Locale;
import java.util.Optional;

/** The two seats in a booth. The host always goes first, the guest second. */
public enum ParticipantRole {
    HOST,
    GUEST;

    public ParticipantRole partner() {
        return this == HOST ? GUEST : HOST;
    }

    /** Lower-case form used in photo URLs, e.g. {@code /photos/host/1}. */
    public String pathSegment() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static Optional<ParticipantRole> fromPathSegment(String value) {
        if (value == null) {
            return Optional.empty();
        }
        for (ParticipantRole role : values()) {
            if (role.pathSegment().equals(value.toLowerCase(Locale.ROOT))) {
                return Optional.of(role);
            }
        }
        return Optional.empty();
    }
}
