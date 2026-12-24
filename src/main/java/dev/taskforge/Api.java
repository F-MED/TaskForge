package dev.taskforge;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
class Api {
  private final Store store;
  private final Bus bus;

  Api(Store store, Bus bus) {
    this.store = store;
    this.bus = bus;
  }

  @GetMapping("/overview")
  Tasks.Snapshot overview() {
    long now = System.currentTimeMillis();
    return store.snapshot(now, bus.mode(), bus.active(now));
  }

  @GetMapping("/health")
  Map<String, Boolean> health() {
    return Map.of("paused", store.paused());
  }

  @GetMapping("/tasks/{id}")
  Tasks.Detail detail(@PathVariable String id) {
    return store.detail(id);
  }

  @PostMapping(value = "/tasks", headers = "X-TaskForge=dashboard")
  @ResponseStatus(HttpStatus.CREATED)
  Tasks.Job create(@RequestBody Tasks.Spec spec) {
    return store.create(spec, System.currentTimeMillis());
  }

  @PostMapping(value = "/tasks/{id}/{action}", headers = "X-TaskForge=dashboard")
  Tasks.Job change(@PathVariable String id, @PathVariable String action) {
    return store.update(id, action, System.currentTimeMillis());
  }

  @PostMapping(value = "/queue/{action}", headers = "X-TaskForge=dashboard")
  Map<String, Boolean> pause(@PathVariable String action) {
    boolean value =
        switch (action) {
          case "pause" -> true;
          case "resume" -> false;
          default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        };
    store.pause(value);
    return Map.of("paused", value);
  }
}
