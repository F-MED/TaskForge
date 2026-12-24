package dev.taskforge;

import static dev.taskforge.Tasks.*;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@Transactional
class Store {
  private final JdbcTemplate db;

  Store(JdbcTemplate db) {
    this.db = db;
  }

  private Job row(ResultSet r, int index) throws SQLException {
    return new Job(
        r.getString("id"),
        r.getString("name"),
        r.getString("kind"),
        r.getLong("created_at"),
        r.getLong("due_at"),
        r.getString("status"),
        r.getInt("attempts"),
        r.getInt("max_attempts"),
        r.getInt("fail_first"),
        r.getInt("repeat_seconds"),
        r.getString("worker"),
        (Long) r.getObject("finished_at"),
        r.getString("result"),
        r.getString("error"));
  }

  private Job get(String id) {
    return db.query("select * from tasks where id=?", this::row, id).stream()
        .findFirst()
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Task not found"));
  }

  private String payload(String id) {
    return db.queryForObject("select payload from tasks where id=?", String.class, id);
  }

  private void event(String id, long now, int attempt, String status, String detail) {
    db.update(
        "insert into events(task_id,at_ms,attempt,state,detail) values (?,?,?,?,?)",
        id,
        now,
        attempt,
        status,
        detail);
  }

  Job create(Spec s, long now) {
    s.validate();
    String id = UUID.randomUUID().toString();
    db.update(
        "insert into tasks(id,name,kind,payload,created_at,due_at,status,max_attempts,fail_first,repeat_seconds) values (?,?,?,?,?,?,'QUEUED',?,?,?)",
        id,
        s.name().trim(),
        s.kind(),
        s.payload(),
        now,
        now + s.delaySeconds() * 1000L,
        s.maxAttempts(),
        s.failFirst(),
        s.repeatSeconds());
    event(
        id,
        now,
        0,
        "QUEUED",
        s.delaySeconds() > 0
            ? "Scheduled in " + s.delaySeconds() + " seconds"
            : "Ready to dispatch");
    return get(id);
  }

  boolean paused() {
    return Boolean.TRUE.equals(
        db.queryForObject("select paused from settings where id=1", Boolean.class));
  }

  void pause(boolean paused) {
    db.update("update settings set paused=? where id=1", paused);
  }

  // A publish reservation expires even when the broker or publisher dies before delivery.
  List<String> reserve(long now) {
    if (paused()
        || db.queryForObject(
                "select count(*) from tasks where status in ('QUEUED','RETRYING') and published_until>?",
                Integer.class,
                now)
            > 6) return List.of();
    var ids =
        db.queryForList(
            "select id from tasks where status in ('QUEUED','RETRYING') and due_at<=? and published_until<=? order by due_at,id limit 12",
            String.class,
            now,
            now);

    return ids.stream().filter(id -> reserveOne(id, now)).toList();
  }

  boolean reserveOne(String id, long now) {
    return db.update(
            "update tasks set published_until=? where id=? and published_until<=? and due_at<=? and status in ('QUEUED','RETRYING')",
            now + 15000,
            id,
            now,
            now)
        == 1;
  }

  Claim claim(String id, String worker, long now) {
    String lease = UUID.randomUUID().toString();
    if (paused()
        || db.update(
                "update tasks set status='RUNNING',attempts=attempts+1,worker=?,lease=?,lease_until=?,published_until=0 where id=? and due_at<=? and status in ('QUEUED','RETRYING')",
                worker,
                lease,
                now + 20000,
                id,
                now)
            == 0) return null;
    var j = get(id);
    event(id, now, j.attempts(), "RUNNING", "Claimed by " + worker);
    return new Claim(j, payload(id), lease);
  }

  boolean finish(Claim c, Outcome outcome, long now) {
    return complete(c.job(), c.lease(), outcome, now, false);
  }

  private boolean complete(Job j, String token, Outcome o, long now, boolean expired) {
    boolean ok = o.error() == null;
    boolean again = ok && j.repeatSeconds() > 0;
    boolean retry = !ok && j.attempts() < j.maxAttempts();
    String state = ok ? "SUCCEEDED" : retry ? "RETRYING" : "DEAD";
    long delay = again ? j.repeatSeconds() * 1000L : retry ? 2000L << (j.attempts() - 1) : 0;
    int changed =
        db.update(
            "update tasks set status=?,result=?,error=?,due_at=?,finished_at=?,lease=null,lease_until=0,attempts=?,worker=? where id=? and lease=? and status='RUNNING' and "
                + (expired ? "lease_until<=?" : "lease_until>?"),
            again ? "QUEUED" : state,
            o.result(),
            o.error(),
            delay > 0 ? now + delay : j.dueAt(),
            delay > 0 ? null : now,
            again ? 0 : j.attempts(),
            again ? null : j.worker(),
            j.id(),
            token,
            now);
    if (changed == 0) return false;
    event(
        j.id(),
        now,
        j.attempts(),
        state,
        ok
            ? o.result()
            : o.error() + (retry ? " · Retry in " + delay / 1000 + "s" : " · No attempts left"));
    if (again) event(j.id(), now, 0, "QUEUED", "Next run in " + j.repeatSeconds() + "s");
    return true;
  }

  void recover(long now) {
    var expired =
        db.query(
            "select * from tasks where status='RUNNING' and lease_until<=? limit 100",
            (r, i) -> new Claim(row(r, i), "", r.getString("lease")),
            now);
    for (var c : expired)
      complete(c.job(), c.lease(), new Outcome(null, "Worker lease expired"), now, true);
  }

  Job update(String id, String action, long now) {
    var current = get(id);
    boolean cancel = "cancel".equals(action);
    int changed;
    if (cancel) {
      changed =
          db.update(
              "update tasks set status='CANCELLED',finished_at=?,lease=null,lease_until=0 where id=? and status in ('QUEUED','RUNNING','RETRYING')",
              now,
              id);
    } else if ("redrive".equals(action)) {
      changed =
          db.update(
              "update tasks set status='QUEUED',attempts=0,fail_first=0,due_at=?,published_until=0,worker=null,error=null,result=null,finished_at=null where id=? and status='DEAD'",
              now,
              id);
    } else throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    if (changed != 1)
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Task already changed");
    event(
        id,
        now,
        cancel ? current.attempts() : 0,
        cancel ? "CANCELLED" : "QUEUED",
        cancel ? "Cancelled by operator" : "Redriven without simulated failures");
    return get(id);
  }

  Detail detail(String id) {
    return new Detail(
        get(id),
        payload(id),
        db.query(
            "select * from events where task_id=? order by seq desc limit 60",
            (r, i) ->
                new Event(
                    r.getLong("at_ms"),
                    r.getInt("attempt"),
                    r.getString("state"),
                    r.getString("detail")),
            id));
  }

  Snapshot snapshot(long now, String mode, List<String> workers) {
    var jobs = db.query("select * from tasks order by created_at desc,id limit 500", this::row);
    var ticks =
        db.query(
            "select at_ms,state from events where at_ms>=? and state in ('SUCCEEDED','DEAD','RETRYING') order by at_ms",
            (r, i) -> new Tick(r.getLong(1), r.getString(2)),
            now - 3600000);
    return new Snapshot(now, paused(), mode, jobs, workers, ticks);
  }

  // Deterministic starter history is generated through the same claim and completion paths.
  void seed(long now) {
    if (paused() || !db.queryForList("select id from tasks limit 1").isEmpty()) return;
    String[] names = {
      "Support ticket digest",
      "Regional sales totals",
      "Normalize catalog",
      "Verify backup manifest",
      "Release notes analysis",
      "Daily order metrics",
      "Format shipment data",
      "Check archive integrity"
    };
    String[] inputs = {
      "A quick brown fox jumps over a lazy dog",
      "125, 319, 412, 160",
      "{\"region\":\"west\",\"orders\":42}",
      "taskforge-demo-2026"
    };
    int[] buckets = {
      1, 2, 3, 2, 4, 3, 5, 4, 3, 6, 4, 6, 7, 4, 3, 5, 4, 7, 8, 6, 4, 6, 3, 5, 6, 8, 5, 7, 4, 5
    };
    int n = 0;
    for (int i = 0; i < buckets.length; i++) {
      for (int k = 0; k < buckets[i]; k++) {
        long at = now - 3600000 + i * 120000L + k * 13000L;
        int index = n++ % 8;
        var job =
            create(
                new Spec(
                    names[index],
                    KINDS.get(index % 4),
                    inputs[index % 4],
                    1,
                    n % 23 == 0 ? 1 : 0,
                    0,
                    0),
                at);
        var claim = claim(job.id(), "demo-" + (n % 3 + 1), at + 300);
        finish(claim, Tasks.execute(claim), at + 2300);
      }
    }
    for (int i = 0; i < 6; i++)
      create(
          new Spec(
              names[i],
              KINDS.get(i % 4),
              inputs[i % 4],
              3,
              i == 2 ? 1 : 0,
              i * 3,
              i < 3 ? 45 + i * 30 : 0),
          now - 6 + i);
  }
}
