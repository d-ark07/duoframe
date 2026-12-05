package com.duoframe.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import com.duoframe.entity.Room;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface RoomRepository extends JpaRepository<Room, Long> {

    Optional<Room> findByCode(String code);

    /**
     * Loads a room with a row lock so concurrent joins, uploads and turn changes in the same room are serialised.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from Room r where r.code = :code")
    Optional<Room> findByCodeForUpdate(String code);

    boolean existsByCode(String code);

    List<Room> findTop50ByUpdatedAtBefore(Instant cutoff);
}
