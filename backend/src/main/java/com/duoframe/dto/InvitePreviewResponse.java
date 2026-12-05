package com.duoframe.dto;

/**
 * Public, unauthenticated information shown on the invitation page before joining.
 *
 * @param availability {@code OPEN} when the guest seat is free, otherwise {@code FULL}
 */
public record InvitePreviewResponse(String code, String hostName, String availability) {
}
