# ESPHome device entity contract

What a device's ESPHome firmware should expose for the server to pick it up
with zero code changes. Controllers resolve entities by **object id**, which
ESPHome derives from the entity name (`sanitize(snake_case(name))`) — so the
contract is really a naming convention: name the entity `Water Level` and the
id `water_level` follows.

Firmware that cannot conform (stock third-party devices) is described by a
_profile_: a data entry in the provider mapping its ids onto the contract's
shapes. See `PROFILES` in
[`scheduleBindings.ts`](../packages/api/src/services/devices/providers/esphome/scheduleBindings.ts).
Profiles match on the `project_name` the firmware reports (`Vendor.Product`).
Adding one must never require a new branch in a controller.

## Units

Numeric schedule sensors should declare `unit_of_measurement`. Recognized
duration units: `d`/`day`/`days`, `h`/`hr`/`hours`, `min`/`minutes`,
`s`/`seconds`. **An undeclared unit reads as days.** Timestamps are epoch
seconds (ESPHome `device_class: timestamp`).

## Water sources (fountains, bowls)

| Object id             | Type          | Required           | Meaning                                                                                                                                                           |
| --------------------- | ------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `water_level`         | sensor, %     | yes                | Fill level, 0–100. The card's gauge. Publish `NaN` (ESPHome's "unknown") rather than a made-up number when the scale has nothing to weigh; the card shows a dash. |
| `unfiltered_weight`   | sensor, g     | for drink tracking | Raw scale stream (10 Hz) during activity.                                                                                                                         |
| `activity`            | binary_sensor | for drink tracking | High while a session is in progress.                                                                                                                              |
| `last_drink_amount`   | sensor, g     | for drink tracking | Device-computed session total.                                                                                                                                    |
| `last_drink_duration` | sensor, s     | for drink tracking | Device-computed session length.                                                                                                                                   |
| `pump_fault`          | binary_sensor | no                 | On when the pump is faulted. Omit if the firmware can't detect faults.                                                                                            |
| `bowl_missing`        | binary_sensor | no                 | On when the bowl is off its scale. Shown only while on, as the reason the level reads a dash. Omit on a device whose vessel is fixed.                             |

### Maintenance schedules (water change, filter change)

A schedule can be stated in any one of three shapes, checked in this order.
Expose whichever your firmware actually knows; don't synthesize a worse shape
from a better one.

1. **Due timestamp** — `water_change_due` / `filter_change_due`
   (+ `water_change_interval` / `filter_change_interval`). Preferred: a due
   moment is a fact that survives reboots and needs no republishing.
2. **Countdown** — `water_days_remaining` / `filter_days_remaining`
   (+ the same interval ids). For firmware that only counts down.
3. **Last serviced** — `water_last_changed` + `water_reminder_interval`.
   Due is derived as last-changed plus interval. (Water only; a filter
   variant can be added to the contract when a device needs it.)

The interval sensor is optional in shapes 1–2 but strongly recommended: the
urgency band is scored as _fraction of the interval remaining_ (so a 12-hour
bowl and a 5-day fountain share one curve), and without an interval the
countdown shows with no urgency and no bar. The server falls back to the
device config's `filterIntervalDays` for the filter bar.

## Litterboxes

| Object id            | Type          | Required           | Meaning                             |
| -------------------- | ------------- | ------------------ | ----------------------------------- |
| `waste_weight`       | sensor, g     | yes                | Accumulated waste since last scoop. |
| `unfiltered_weight`  | sensor, g     | for visit tracking | Raw scale stream during activity.   |
| `activity`           | binary_sensor | for visit tracking | High while a visit is in progress.  |
| `litter_remaining`   | sensor, kg    | no                 | Litter left in the box.             |
| `litter_level`       | sensor, %     | no                 | The same litter as a share of full. |
| `full_litter_weight` | number, kg    | for the litter row | Capacity, as the owner sets it.     |
| `visits_since_clean` | sensor        | no                 | Visit count since last scoop.       |

The litter row is a composite: `litter_remaining` is the reading, because
litter is bought and refilled by weight, while `litter_level` draws the bar and
sets the urgency band, because a band in kilograms would mean something
different in every box. That share only exists against a capacity, so the row
is shown **only while `full_litter_weight` is set** — an ESPHome number nobody
has typed into publishes `0`, and a `0` here is read as unset, not as a box
that holds nothing. Firmware with a capacity but no `litter_level` still gets
both, divided server-side; the server also falls back to the device config's
`litterFullKg` when the firmware exposes no number at all.

### Maintenance schedule (deep clean / full litter change)

Same shapes as the water schedules, checked in this order:

1. **Due timestamp** — `deep_clean_due` (+ `litter_change_interval`).
2. **Countdown** — `deep_clean_timer` (+ `litter_change_interval`). Days,
   fractional, negative once overdue; NaN while no deadline has ever been
   set — publishing `0` there would claim a deadline nobody set.

Optional sensors earn card rows only while they publish **finite** values:
the server ignores NaN/unknown readings rather than rendering a lie.
Observational counters (`waste_weight`, `visits_since_clean`) are
deliberately **not** restored across a power cycle — the box may have been
moved, cleaned, or used while off, so post-boot they stay NaN until the next
reset re-anchors them. The event log on the server is the durable memory,
not the device.

### Visit record over MQTT (optional)

A litterbox that runs its own analyzer can publish the record of each visit
on `<prefix>/<node>/visit/last` (retained) of any `mqtt` account the server
holds, where `<prefix>` is the account's topic prefix (default `cathealth`)
and `<node>` is the ESPHome node name the device reports on the native API.
The payload is the `LBV1` frame described in
[`visitFrame.ts`](../packages/shared/src/binary/litterbox/visitFrame.ts):
the device's sample buffer verbatim plus a JSON trailer with its verdict,
box event and configuration.

When a record arrives the server prefers it to the samples it collected
over the native API: a native session waits 20 s for the record before it
is scored on its own, and a record that arrives later attaches itself to
the natively scored visit. Retained redelivery after a reconnect is
recognised and ignored. The visit is stored as `raw_data` v3 (the frame
untouched behind the server's context block) with the device's verdict on
`data.device_verdict`; the server's own analyzer still decides the
canonical fields, by the rules saved in the app for that box and each cat
(the box's _Visit rules_ page and each cat's _Visit classification_ page), not by
the `config` in the trailer. Box
verdicts become `litterbox_maintenance` events (`scoop`, `deep_clean`,
`top_up`, `lifted`; a top-up is stored as `litter_addition`); a record
whose `continued` flag is set carries the waste of the visit it continues.

Three optional fields of the trailer's `box` describe what moved the scale
besides waste. A missing one counts as zero or false.

| Field         | Meaning                                                            |
| ------------- | ------------------------------------------------------------------ |
| `lid_delta`   | Grams the lid going back on (or coming off) moved the level by     |
| `low_end`     | The visit ended well below where it began, with nothing to say why |
| `recovered_g` | Grams the box came back up to where it stood before such a low end |

The stored waste of a visit is what the server's analyzer found (the last
reading where the scale never settled), less `recovered_g` and less
`lid_delta`, and never below zero. A lid that had already moved before the
cat got in is not subtracted.

A record that is not maintenance is stored unscored (no pet,
`no_elimination`, no segments), and is not judged by a later re-score, when
any of these holds: `long_enough` is false, `continued` is true, `visit` is
null, fewer samples are `stored` than were taken (`samples`), or `low_end`
is true. One exception: when the record arrives after the native session
was already scored and carries a `visit` verdict, that event keeps its
judgement and takes the device's verdict (and the record's samples, if
they are complete).

`activity` and `unfiltered_weight` stay required: presence and the
snapshot timing depend on the live edge, and they are the fallback when the
broker is down.

### Cats (optional)

A litterbox that matches visits against a weight it keeps per cat can let the
server correct those weights. It needs two user-defined actions that answer
their caller, which takes ESPHome 2025.12 or newer:

- **`get_cats()`**, with `supports_response: only`, answers the cats the box
  knows:

  ```json
  {
    "match_tolerance": 0.1,
    "cats": [{ "id": 1, "name": "Tigger", "weight": 4.31 }]
  }
  ```

  `id` is the number `set_cat_weight` takes. `name` is what the app keeps a
  cat's link by, so give each cat its own; one that is renamed has to be linked
  again. `weight` is in kilograms, `0` when none is stored.
  `match_tolerance` is how far from a cat's weight, as a share of it, a reading
  still counts as that cat; the app warns about two cats closer than that.

- **`set_cat_weight(cat: int, weight: float)`** stores a weight in kilograms,
  and `0` clears it. It answers with success, or with an error message when it
  stored nothing. A call can arrive during a visit, so judge a visit by the
  weights it started with.

The server asks for the cats before each check rather than following a sensor,
so sensors for the same weights are the firmware's own business.

The cats are linked to pets in the device's settings. A linked cat is then kept
at its pet's latest recorded weight, and cleared while the pet is away.
Two servers syncing one box overwrite each other, so a second one switches it off
with `"pet_sync": false` on the box's account in its `ACCOUNT_OVERRIDES` file.

## Battery litter boxes (MQTT only)

A litterbox that runs on a battery sleeps between visits, so there is no
native API connection to hold. It is a device of the `mqtt` account and says
everything on the broker, under `<prefix>/<node>` (for example
`cathealth/litterbox2`). Messages are QoS 1, except the `online` the box
sends as it connects and the `offline` of its last will, which are QoS 0.

| Topic             | Direction     | Retained | Payload                                                                                     |
| ----------------- | ------------- | -------- | ------------------------------------------------------------------------------------------- |
| `visit/last`      | box to app    | yes      | One `LBV1` visit record, as [above](#visit-record-over-mqtt-optional)                       |
| `stats`           | box to app    | yes      | The check-in, JSON                                                                          |
| `status`          | box to app    | yes      | `online`, `asleep`, or `offline` (the box's last will)                                      |
| `cmd/firmware`    | app to box    | yes      | The update that waits, JSON; empty when none does                                           |
| `cmd/maintenance` | anyone to box | yes      | While it says `on`, the box stays awake once it reaches the broker; the app does not use it |
| `cmd/echo`        | box to box    | no       | A token the box sends itself                                                                |

There is no native session, so a visit is scored from its record alone. The
rules saved in the app apply as they do to any other box.

### Check-in

The box sends `stats` each time it connects, again before it sleeps, and at
its check-in interval while it stays awake for long. `kind` makes the box
discoverable. Fields the server does not know are ignored.

| Field                              | Meaning                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `kind`                             | `"litterbox"`                                                              |
| `at`                               | Unix seconds on the box's clock, null while it is not set                  |
| `heartbeat_s`                      | Seconds between check-ins, at most a week                                  |
| `pending`                          | Visits the broker has not confirmed yet, or null                           |
| `project`                          | The firmware's ESPHome node name                                           |
| `chip`                             | ESP-IDF chip id (9 is the ESP32-S3), or null                               |
| `slot`                             | Bytes an update may take, or null                                          |
| `fw`                               | The running build: first 8 hex characters of its ELF SHA-256               |
| `ota_send`                         | `send` of the last update notice the box read, or null                     |
| `ota_result`                       | `not_yet`, `installed`, `went_back`, `failed`, or null while there is none |
| `ota_reason`                       | Why, in one of the words under [Results](#results), or null                |
| `battery_v`, `battery_pct`, `rssi` | Optional readings: volts, percent, dBm                                     |

The box says `asleep` last, after its final check-in. It is online for as long
as it checks in on schedule, asleep or not, and offline once two intervals and
15 minutes have passed since it was last heard from. That moment is the `at`
of the check-in, or the end of a later visit, never the time a message
arrived: the broker may deliver one hours late. A check-in without `at` counts
as contact, at its arrival, only when it is known to be new.

A QoS 1 publish that "succeeds" says only that the client took the bytes, and
the box sleeps soon after. So after a visit it publishes a random token to
`cmd/echo`, which it subscribes to itself, and keeps the visit until the token
comes back. Without an answer it sends the visit again at a later wake; the
server recognises the repeat by the record's id. A record from a box with no
clock (`clock_valid` false, id 0) is recognised by its content, and its event
is marked _Time uncertain_.

### Keeping messages

`visit/last` is retained, so without further help only the latest visit
survives a time when the app is off. _Keep messages while the app is off_ on
the MQTT account connects with a session the broker keeps: it queues every
message and delivers them when the app starts. Broker limits still apply
(Mosquitto: `max_queued_messages`), as does a broker restart without
persistence. The setting is off by default.

Device commands that were queued are never carried out. The app publishes a
token to its own `<prefix>/hub/connections/<id>/caught-up` once it has
subscribed; what arrives before the token comes back was held. This relies on
the broker sending one session's messages in the order it took them.

### Sending firmware

A box's settings page takes the application image ESPHome builds
(`firmware.ota.bin`). The server refuses a file that is not an ESP32 image, is
for another `project` or `chip`, is larger than `slot`, or does not contain
`/api/firmware/`, without which the box could not collect the next update. It
therefore needs one check-in first. The file stays in the app's data folder (`FIRMWARE_PATH`)
and nothing is sent to the box, which is asleep. _Send to box_ leaves a notice
on `cmd/firmware`:

```json
{
  "send": "9f2c41aa",
  "fw": "7be20312",
  "size": 1102544,
  "md5": "<32 hex>",
  "code": "<32 hex>"
}
```

At its next check-in the box downloads `/api/firmware/<code>` from the app's
address, which is built into its firmware (a public host name must be in
`ALLOWED_HOSTS`). The code works only while the send waits. The box checks
size and MD5, starts the new build on trial, and goes back to the old one
unless Wi-Fi, the broker and the scale all work within 3 minutes. During the
trial it already reports the new `fw`, with `ota_result` null. The notice is
cleared when the update has ended or is cancelled, and when the device is
switched off or pointed at another node.

#### Results

| `ota_result` | Meaning                                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_yet`    | Still waiting. The box tries again at a later wake                                                                                                                            |
| `installed`  | The new build passed its trial. With a reason it stays although it did not pass: there was no earlier build to run, or an upload over the box's hotspot ended the trial early |
| `went_back`  | The new build failed its trial, or kept crashing soon after it was `installed`, and the earlier one runs again                                                                |
| `failed`     | Three downloads failed, one per wake. Send it again to retry                                                                                                                  |

| `ota_reason` | Meaning                                                                       |
| ------------ | ----------------------------------------------------------------------------- |
| `busy`       | A visit is open or unsent, something is on the scale, or it is not calibrated |
| `battery`    | Not above 25 % and 3.6 V, or the gauge does not answer                        |
| `download`   | The file could not be fetched                                                 |
| `checksum`   | The file did not match the notice                                             |
| `crash`      | The new build crashed, hung or lost power on trial, or kept crashing after it |
| `wifi`       | The new build did not reach Wi-Fi                                             |
| `broker`     | The new build did not reach the broker                                        |
| `scale`      | The new build got no usable reading from the scale                            |

At each connection the first check-in still names the previous send, and a
corrected one follows about a second later. The app says that the box checked
in without seeing an update only once a later message settles it. The usual
cause is the broker: it does not tell a client that its publish was refused.

#### Before you rely on it

- **Files are not signed.** The box installs what the notice names. Anyone
  who can publish to `cmd/firmware` and serve a file at the app's address can
  replace its firmware, and so can anyone who can open the app, which has no
  login. Restrict both.
- **A firmware file holds the Wi-Fi password**, and the broker's. Treat the
  file, backups of the data folder and the download code as secrets.
- **Two copies of the app must not share a broker and topic prefix.** Each
  publishes what it knows to `cmd/firmware`, so one would withdraw the other's
  update. Give a test copy a prefix or a broker of its own.

### Broker permissions

With Mosquitto's `acl_file`, for a box that logs in as `litterbox2` and an
app that logs in as `pet-assistant`. Add these lines to what the app is
already allowed: they cover the battery box and the app's own node, not Home
Assistant discovery, for example, which needs its own.

```
user litterbox2
topic write cathealth/litterbox2/#
topic read cathealth/litterbox2/cmd/#

user pet-assistant
topic read cathealth/#
topic readwrite cathealth/hub/#
topic write cathealth/litterbox2/cmd/firmware
```

## Diagnostics (any device)

Resolved by `device_class` first, conventional ids second — no contract name
required: signal strength (`device_class: signal_strength`, or
`wifi_signal`/`wifi_signal_db`) and battery (`device_class: battery`, or
`battery_level`). These render in the card's status drawer; battery also
claims a card row when unhealthy.
