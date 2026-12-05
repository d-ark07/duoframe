package com.duoframe.dto;

/** A confirmed photo. The URL includes the revision so a retake never hits a stale cache entry. */
public record PhotoDto(int slot, int revision, String url) {
}
