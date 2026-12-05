package com.duoframe.dto;

/** Error body for every failed API call. {@code code} is stable and machine readable. */
public record ErrorResponse(String code, String message) {
}
