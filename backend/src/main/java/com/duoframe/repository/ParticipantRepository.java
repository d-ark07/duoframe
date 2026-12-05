package com.duoframe.repository;

import java.util.Optional;

import com.duoframe.entity.Participant;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ParticipantRepository extends JpaRepository<Participant, Long> {

    @EntityGraph(attributePaths = "room")
    Optional<Participant> findByTokenHash(String tokenHash);
}
