package com.duoframe.dto;

import java.time.Instant;
import java.time.LocalDate;

import com.duoframe.entity.ParticipantRole;
import com.duoframe.entity.StripFilter;
import com.duoframe.entity.StripLayout;
import com.duoframe.entity.StripTheme;

/**
 * Shared strip customisation plus the state of the stored rendering.
 *
 * @param settingsRevision  increases whenever a setting changes; a stored strip is only {@code ready} when it was
 *                          rendered from the current revision
 * @param settingsUpdatedBy whose browser is expected to render the next version
 * @param ready             a stored strip matching the current settings can be downloaded
 */
public record StripDto(
        String title,
        LocalDate date,
        StripTheme theme,
        StripLayout layout,
        StripFilter filter,
        int settingsRevision,
        ParticipantRole settingsUpdatedBy,
        boolean ready,
        Integer width,
        Integer height,
        Long bytes,
        Instant updatedAt,
        String pngUrl,
        String jpegUrl) {
}
