package com.duoframe.service;

import static com.duoframe.entity.ParticipantRole.GUEST;
import static com.duoframe.entity.ParticipantRole.HOST;
import static org.assertj.core.api.Assertions.assertThat;

import com.duoframe.entity.RoomStatus;
import org.junit.jupiter.api.Test;

class RoomStatusTest {

    @Test
    void onlyTheActiveParticipantMayCapture() {
        assertThat(RoomStatus.HOST_CAPTURING.isActive(HOST)).isTrue();
        assertThat(RoomStatus.HOST_CAPTURING.isActive(GUEST)).isFalse();
        assertThat(RoomStatus.GUEST_CAPTURING.isActive(GUEST)).isTrue();
        assertThat(RoomStatus.GUEST_CAPTURING.isActive(HOST)).isFalse();
        assertThat(RoomStatus.COMPLETED.activeRole()).isEmpty();
    }

    @Test
    void photoVisibilityFollowsTheTurns() {
        // own photos always visible
        for (RoomStatus status : RoomStatus.values()) {
            assertThat(status.photosVisible(HOST, HOST)).isTrue();
            assertThat(status.photosVisible(GUEST, GUEST)).isTrue();
        }
        // guest sees host photos once passed
        assertThat(RoomStatus.HOST_CAPTURING.photosVisible(GUEST, HOST)).isFalse();
        assertThat(RoomStatus.GUEST_CAPTURING.photosVisible(GUEST, HOST)).isTrue();
        // host sees guest photos only at the reveal
        assertThat(RoomStatus.GUEST_CAPTURING.photosVisible(HOST, GUEST)).isFalse();
        assertThat(RoomStatus.COMPLETED.photosVisible(HOST, GUEST)).isTrue();
    }

    @Test
    void namesAreCleaned() {
        assertThat(RoomService.cleanName("  Asha \n  Rao ")).isEqualTo("Asha Rao");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> RoomService.cleanName("   "))
                .isInstanceOf(ApiException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> RoomService.cleanName("x".repeat(25)))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void roomCodesAreReadable() {
        TokenService tokens = new TokenService();
        for (int i = 0; i < 500; i++) {
            String code = tokens.newRoomCode();
            assertThat(code).hasSize(6).doesNotContain("0", "O", "1", "I", "L");
            assertThat(tokens.normalizeCode(code.toLowerCase())).isEqualTo(code);
        }
        assertThat(tokens.normalizeCode("abc")).isNull();
        assertThat(tokens.normalizeCode("../../")).isNull();
    }

    @Test
    void imageSniffingIgnoresClaimedContentType() {
        assertThat(ImageInspector.detect(com.duoframe.TestImages.jpeg(1))).isEqualTo(ImageInspector.Format.JPEG);
        assertThat(ImageInspector.detect(com.duoframe.TestImages.png(200, 200, 1))).isEqualTo(ImageInspector.Format.PNG);
        assertThat(ImageInspector.detect("<svg></svg>".getBytes())).isNull();
        assertThat(ImageInspector.detect(new byte[3])).isNull();
    }
}
