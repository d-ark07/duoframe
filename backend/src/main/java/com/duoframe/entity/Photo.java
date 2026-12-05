package com.duoframe.entity;

import java.time.Instant;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;

/**
 * Metadata for one confirmed photo. The image itself lives in file storage under {@link #storageKey}.
 * A slot holds exactly one photo; retaking replaces the file and bumps {@link #revision}.
 */
@Entity
@Table(name = "photos", uniqueConstraints =
        @UniqueConstraint(name = "uk_photos_participant_slot", columnNames = {"participant_id", "slot"}))
public class Photo {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "participant_id", nullable = false)
    private Participant participant;

    @Column(nullable = false)
    private int slot;

    @Column(nullable = false)
    private int revision;

    @Column(name = "storage_key", nullable = false, length = 255)
    private String storageKey;

    @Column(name = "content_type", nullable = false, length = 32)
    private String contentType;

    /** SHA-256 of the file; lets the server ignore an identical re-upload (e.g. a network retry). */
    @Column(name = "content_hash", nullable = false, length = 64)
    private String contentHash;

    @Column(name = "size_bytes", nullable = false)
    private long sizeBytes;

    @Column(nullable = false)
    private int width;

    @Column(nullable = false)
    private int height;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Photo() {
        // for JPA
    }

    public Photo(Participant participant, int slot, Instant now) {
        this.participant = participant;
        this.slot = slot;
        this.createdAt = now;
    }

    /** Points this slot at a newly stored file and returns the key of the file it replaced, if any. */
    public String replaceFile(String storageKey, String contentType, String contentHash, long sizeBytes, int width,
                              int height, Instant now) {
        String previous = this.storageKey;
        this.storageKey = storageKey;
        this.contentType = contentType;
        this.contentHash = contentHash;
        this.sizeBytes = sizeBytes;
        this.width = width;
        this.height = height;
        this.updatedAt = now;
        this.revision++;
        return previous;
    }

    public Long getId() {
        return id;
    }

    public Participant getParticipant() {
        return participant;
    }

    public int getSlot() {
        return slot;
    }

    public int getRevision() {
        return revision;
    }

    public String getStorageKey() {
        return storageKey;
    }

    public String getContentType() {
        return contentType;
    }

    public String getContentHash() {
        return contentHash;
    }

    public long getSizeBytes() {
        return sizeBytes;
    }

    public int getWidth() {
        return width;
    }

    public int getHeight() {
        return height;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
