package com.duoframe.entity;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * One of the two people in a room. The participant's secret token is only stored as a SHA-256 hash.
 */
@Entity
@Table(name = "participants", uniqueConstraints = {
        @UniqueConstraint(name = "uk_participants_room_role", columnNames = {"room_id", "role"}),
        @UniqueConstraint(name = "uk_participants_token", columnNames = "token_hash")
})
public class Participant {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "room_id", nullable = false)
    private Room room;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(nullable = false, length = 8)
    private ParticipantRole role;

    @Column(name = "display_name", nullable = false, length = 24)
    private String displayName;

    @Column(name = "token_hash", nullable = false, length = 64)
    private String tokenHash;

    @Column(name = "joined_at", nullable = false)
    private Instant joinedAt;

    @Column(name = "last_seen_at")
    private Instant lastSeenAt;

    /** Set when the participant confirms their four photos (host: "Pass to partner", guest: "Finish"). */
    @Column(name = "submitted_at")
    private Instant submittedAt;

    @OneToMany(mappedBy = "participant", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("slot ASC")
    private List<Photo> photos = new ArrayList<>();

    protected Participant() {
        // for JPA
    }

    public Participant(Room room, ParticipantRole role, String displayName, String tokenHash, Instant now) {
        this.room = room;
        this.role = role;
        this.displayName = displayName;
        this.tokenHash = tokenHash;
        this.joinedAt = now;
        this.lastSeenAt = now;
    }

    public Optional<Photo> photo(int slot) {
        return photos.stream().filter(p -> p.getSlot() == slot).findFirst();
    }

    public int photoCount() {
        return photos.size();
    }

    public boolean hasSubmitted() {
        return submittedAt != null;
    }

    public void addPhoto(Photo photo) {
        photos.add(photo);
    }

    public void markSubmitted(Instant now) {
        this.submittedAt = now;
    }

    public void markSeen(Instant now) {
        this.lastSeenAt = now;
    }

    public Long getId() {
        return id;
    }

    public Room getRoom() {
        return room;
    }

    public ParticipantRole getRole() {
        return role;
    }

    public String getDisplayName() {
        return displayName;
    }

    public String getTokenHash() {
        return tokenHash;
    }

    public Instant getJoinedAt() {
        return joinedAt;
    }

    public Instant getLastSeenAt() {
        return lastSeenAt;
    }

    public Instant getSubmittedAt() {
        return submittedAt;
    }

    public List<Photo> getPhotos() {
        return photos;
    }
}
