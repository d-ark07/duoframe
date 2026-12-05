package com.duoframe.dto;

import java.time.LocalDate;

import com.duoframe.entity.StripFilter;
import com.duoframe.entity.StripLayout;
import com.duoframe.entity.StripTheme;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * Strip customisation shared by both participants.
 *
 * @param title an empty title hides the title line
 * @param date  {@code null} hides the date
 */
public record StripSettingsRequest(
        @Size(max = 40) String title,
        LocalDate date,
        @NotNull StripTheme theme,
        @NotNull StripLayout layout,
        @NotNull StripFilter filter) {
}
