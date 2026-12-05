package com.duoframe.entity;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * A two-person booth. Image binaries are never stored here: photos and the rendered strip live in file storage
 * and are referenced by a storage key.
 *
 * <p>Strip customisation is versioned with {@link #settingsRevision}. A rendered strip remembers the settings
 * revision it was drawn from ({@link #stripRenderedRevision}), so the server can reject a rendering made from
 * outdated settings and ignore duplicate uploads of the same rendering.
 */
@Entity
@Table(name = "rooms")
public class Room {

    public static final int PHOTOS_PER_PARTICIPANT = 4;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, unique = true, length = 8)
    private String code;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(nullable = false, length = 24)
    private RoomStatus status = RoomStatus.HOST_CAPTURING;

    /** Incremented on every persisted change; clients use it to ignore out-of-order snapshots. */
    @Column(nullable = false)
    private long revision;

    /** {@code null} means "use both names"; an empty string hides the title. */
    @Column(name = "strip_title", length = 40)
    private String stripTitle;

    /** {@code null} hides the date on the strip. */
    @Column(name = "strip_date")
    private LocalDate stripDate;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "strip_theme", nullable = false, length = 16)
    private StripTheme stripTheme = StripTheme.CREAM;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "strip_layout", nullable = false, length = 16)
    private StripLayout stripLayout = StripLayout.CLASSIC;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "strip_filter", nullable = false, length = 16)
    private StripFilter stripFilter = StripFilter.NATURAL;

    @Column(name = "settings_revision", nullable = false)
    private int settingsRevision = 1;

    /** Who changed the settings last; that participant's browser is expected to render the strip. */
    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "settings_updated_by", length = 8)
    private ParticipantRole settingsUpdatedBy;

    @Column(name = "strip_rendered_revision")
    private Integer stripRenderedRevision;

    @Column(name = "strip_storage_key", length = 255)
    private String stripStorageKey;

    @Column(name = "strip_width")
    private Integer stripWidth;

    @Column(name = "strip_height")
    private Integer stripHeight;

    @Column(name = "strip_bytes")
    private Long stripBytes;

    @Column(name = "strip_updated_at")
    private Instant stripUpdatedAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "completed_at")
    private Instant completedAt;

    @OneToMany(mappedBy = "room", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<Participant> participants = new ArrayList<>();

    protected Room() {
        // for JPA
    }

    public Room(String code, LocalDate stripDate, Instant now) {
        this.code = code;
        this.stripDate = stripDate;
        this.createdAt = now;
        this.updatedAt = now;
    }

    /** Records a state change: bumps the revision clients use to order snapshots. */
    public void touch(Instant now) {
        this.revision++;
        this.updatedAt = now;
    }

    public Optional<Participant> participant(ParticipantRole role) {
        return participants.stream().filter(p -> p.getRole() == role).findFirst();
    }

    public void addParticipant(Participant participant) {
        participants.add(participant);
    }

    public void passToGuest() {
        this.status = RoomStatus.GUEST_CAPTURING;
    }

    public void markCompleted(ParticipantRole finishedBy, Instant now) {
        this.status = RoomStatus.COMPLETED;
        this.completedAt = now;
        // The participant who completed the booth renders the first strip.
        this.settingsUpdatedBy = finishedBy;
    }

    /** Applies new strip settings; returns {@code false} (and changes nothing) when they are identical. */
    public boolean applyStripSettings(String title, LocalDate date, StripTheme theme, StripLayout layout,
                                      StripFilter filter, ParticipantRole by) {
        boolean same = Objects.equals(stripTitle, title) && Objects.equals(stripDate, date)
                && stripTheme == theme && stripLayout == layout && stripFilter == filter;
        if (same) {
            return false;
        }
        this.stripTitle = title;
        this.stripDate = date;
        this.stripTheme = theme;
        this.stripLayout = layout;
        this.stripFilter = filter;
        this.settingsRevision++;
        this.settingsUpdatedBy = by;
        return true;
    }

    public boolean isStripCurrent() {
        return stripRenderedRevision != null && stripRenderedRevision == settingsRevision;
    }

    /** Stores a rendered strip and returns the storage key of the strip it replaced, if any. */
    public String recordStrip(String storageKey, int width, int height, long bytes, Instant now) {
        String previous = this.stripStorageKey;
        this.stripRenderedRevision = settingsRevision;
        this.stripStorageKey = storageKey;
        this.stripWidth = width;
        this.stripHeight = height;
        this.stripBytes = bytes;
        this.stripUpdatedAt = now;
        return previous;
    }

    public Long getId() {
        return id;
    }

    public String getCode() {
        return code;
    }

    public RoomStatus getStatus() {
        return status;
    }

    public long getRevision() {
        return revision;
    }

    public String getStripTitle() {
        return stripTitle;
    }

    public LocalDate getStripDate() {
        return stripDate;
    }

    public StripTheme getStripTheme() {
        return stripTheme;
    }

    public StripLayout getStripLayout() {
        return stripLayout;
    }

    public StripFilter getStripFilter() {
        return stripFilter;
    }

    public int getSettingsRevision() {
        return settingsRevision;
    }

    public ParticipantRole getSettingsUpdatedBy() {
        return settingsUpdatedBy;
    }

    public Integer getStripRenderedRevision() {
        return stripRenderedRevision;
    }

    public String getStripStorageKey() {
        return stripStorageKey;
    }

    public Integer getStripWidth() {
        return stripWidth;
    }

    public Integer getStripHeight() {
        return stripHeight;
    }

    public Long getStripBytes() {
        return stripBytes;
    }

    public Instant getStripUpdatedAt() {
        return stripUpdatedAt;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public Instant getCompletedAt() {
        return completedAt;
    }

    public List<Participant> getParticipants() {
        return participants;
    }
}
