package com.duoframe.entity;

/**
 * How the eight alternating frames are arranged. Both layouts keep the same reading order
 * (host 1, guest 1, host 2, guest 2, ...).
 */
public enum StripLayout {
    /** A single column of eight frames. */
    CLASSIC,
    /** Four rows, each pairing the host's and the guest's photo side by side. */
    PAIRS
}
