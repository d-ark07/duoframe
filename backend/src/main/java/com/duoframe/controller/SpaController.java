package com.duoframe.controller;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Invitation links look like {@code /r/K7PQ2M}. They are served by the single-page frontend, which reads the code
 * from the URL.
 */
@Controller
public class SpaController {

    @GetMapping({"/r/{code}", "/r/{code}/"})
    public String room() {
        return "forward:/index.html";
    }
}
