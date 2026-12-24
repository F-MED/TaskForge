package dev.taskforge;

import java.math.BigDecimal;
import java.math.MathContext;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

final class Tasks {
  static final List<String> KINDS = List.of("WORDS", "NUMBERS", "JSON", "CHECKSUM");
  static final JsonMapper JSON = JsonMapper.builder().build();

  private Tasks() {}

  record Spec(
      String name,
      String kind,
      String payload,
      int maxAttempts,
      int failFirst,
      int delaySeconds,
      int repeatSeconds) {
    Spec validate() {
      if (name == null
          || name.isBlank()
          || name.length() > 80
          || kind == null
          || !KINDS.contains(kind)
          || payload == null
          || payload.isBlank()
          || payload.length() > 8192
          || payload.indexOf(0) >= 0
          || name.indexOf(0) >= 0
          || maxAttempts < 1
          || maxAttempts > 5
          || failFirst < 0
          || failFirst > 5
          || delaySeconds < 0
          || delaySeconds > 604800
          || (repeatSeconds != 0 && (repeatSeconds < 30 || repeatSeconds > 86400))) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid task settings");
      }
      return this;
    }
  }

  record Job(
      String id,
      String name,
      String kind,
      long createdAt,
      long dueAt,
      String status,
      int attempts,
      int maxAttempts,
      int failFirst,
      int repeatSeconds,
      String worker,
      Long finishedAt,
      String result,
      String error) {}

  record Claim(Job job, String payload, String lease) {}

  record Event(long at, int attempt, String state, String detail) {}

  record Detail(Job job, String payload, List<Event> events) {}

  record Tick(long at, String state) {}

  record Snapshot(
      long now,
      boolean paused,
      String mode,
      List<Job> jobs,
      List<String> workers,
      List<Tick> ticks) {}

  record Outcome(String result, String error) {}

  static Outcome execute(Claim claim) {
    if (claim.job.attempts <= claim.job.failFirst)
      return new Outcome(null, "Simulated transient failure");
    String input = claim.payload;
    try {
      String result =
          switch (claim.job.kind) {
            case "WORDS" -> {
              var words = input.strip().split("\\s+");
              yield "Words: "
                  + words.length
                  + " · Unique: "
                  + Arrays.stream(words).distinct().count()
                  + " · Characters: "
                  + input.codePointCount(0, input.length());
            }
            case "NUMBERS" -> {
              var values = input.strip().split("[,\\s]+");
              if (values.length == 0) throw new NumberFormatException();
              BigDecimal sum = BigDecimal.ZERO;
              for (String value : values) {
                if (!value.matches("[-+]?\\d{1,30}(\\.\\d{1,12})?"))
                  throw new NumberFormatException();
                sum = sum.add(new BigDecimal(value));
              }
              yield "Count: "
                  + values.length
                  + " · Sum: "
                  + sum
                  + " · Mean: "
                  + sum.divide(BigDecimal.valueOf(values.length), MathContext.DECIMAL64);
            }
            case "JSON" -> {
              var node = JSON.readTree(input);
              yield JSON.writeValueAsString(node);
            }
            case "CHECKSUM" ->
                HexFormat.of()
                    .formatHex(
                        MessageDigest.getInstance("SHA-256")
                            .digest(input.getBytes(StandardCharsets.UTF_8)));
            default -> throw new IllegalArgumentException();
          };
      return new Outcome(result, null);
    } catch (RuntimeException | NoSuchAlgorithmException e) {
      return new Outcome(null, "Invalid input for " + claim.job.kind);
    }
  }
}
