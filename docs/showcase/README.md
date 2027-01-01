# What I changed in Pet Assistant, and why

I run Pet Assistant for two cats with two litter boxes. This branch is my version. Take code, or just the ideas, and build them
your own way.

**[Try the demo](https://brianoslinker.github.io/cat-health/)**: the real screens with two made-up cats, Biscuit and Pepper. Nothing is
saved. **Try another scene**, in the dark strip at the top, picks what is going on:

- [Health changes](https://brianoslinker.github.io/cat-health/?scene=health), where it starts: Biscuit is losing weight quickly and leaves very little in the box; Pepper's
  changes are slow.
- [Unsteady scale](https://brianoslinker.github.io/cat-health/?scene=scale): the cats are well, and the Bedroom box has a bad connection.
- [Nothing wrong](https://brianoslinker.github.io/cat-health/?scene=well): how quiet it is on an ordinary day.

Your `main` up to `cc5d279` (28 December) is merged in. This guide, the demo and the pictures are from 1 January 2027. The full list of what differs is in
[DIFFERENCES.md](DIFFERENCES.md). I wrote it with Claude's help. The limits below are my choices, tried on two cats, and no vet has
checked them or the wording.

| Idea                                                          | Look at it in the demo                                                                             |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [Say what changed, not only what happened](#say-what-changed) | Overview, both cats                                                                                |
| [Litter box and water page](#litter-box-and-water-page)       | Overview, Litter box, Details                                                                      |
| [Goal weight and weight loss](#goal-weight-and-weight-loss)   | Overview, the weight card                                                                          |
| [Admit when the data is poor](#admit-when-the-data-is-poor)   | [Devices, with the unsteady scale](https://brianoslinker.github.io/cat-health/devices?scene=scale) |
| [Food in grams a day](#food-in-grams-a-day)                   | Health                                                                                             |
| [Rules for each box and cat](#rules-for-each-box-and-cat)     | Settings, a cat, Visit classification                                                              |
| [Battery boxes that sleep](#battery-boxes-that-sleep)         | Devices, Bedroom box                                                                               |

## Say what changed

![Pepper's Overview: more pees than usual, and weight drifting down](images/overview-pepper.png)

Charts show what happened, but I had to work out for myself whether it was normal for that cat. The litter box card now says it in
words, compared with **her own** past.

- Her last 8 weeks of pees a day are compared with all the days before. A change is raised at 2.75 standard deviations and ends at
  half that, so the message doesn't flicker.
- Before 56 good days it says it is still learning. A slow change over weeks is what this finds; it can't spot an emergency.
- So the litter box page always has a row "Straining to pee? Call a vet", whatever the numbers say. It opens by itself
  when she has gone unusually long without a pee.
- The four cards share one layout, and a tap anywhere on Weight or Litter box opens its page. A household that doesn't log food can hide that
  button in Settings.

Code: [`peeComparison.ts`](../../packages/api/src/services/litterbox/peeComparison.ts),
[`litterSummary.ts`](../../packages/api/src/services/litterbox/litterSummary.ts),
[`LitterBoxCard.tsx`](../../packages/ui/src/pages/overview/components/LitterBoxCard.tsx)

## Litter box and water page

![Biscuit's litter box page: several visits that left little or no pee](images/litter-box-biscuit.png)

One page to look at before calling the vet: when she last went, how much, and whether the boxes can be trusted. What is fine stays
folded: "Litter boxes: Working" opens by itself when one is offline or faulty.

- Visits that left almost nothing are drawn as dashed circles and not counted as pees.
- It marks a long time without a pee: longer than any gap of hers in the last 4 weeks, never under 48 hours, always by 72.
- **Repeated squats:** two over 10 seconds within 48 hours that each left under 15 g warn of straining, whatever the visits were called. The
  limits come from one cat.
- A visit without a cat is listed with a button to choose one, because it makes somebody's count too low.
- **Please check** marks a visit where the cat held still long enough to count, but nothing was weighed. It also marks close calls
  between pee and poop, for a cat judged by [length](#rules-for-each-box-and-cat).
- **Daily average** is an experiment, folded away: the average of the last seven full days in mL and mL per kg, beside her own usual. It
  says "at least" when a pee had no amount or no cat, and never warns.

## Goal weight and weight loss

![Biscuit's weight page: a goal, a fast-loss warning and the history](images/weight-biscuit.png)

- **Fast loss:** 2 % a week or more, comparing the middle of three weighed days with three about a week earlier. The warning stays
  until the weight comes back or you dismiss it, not when the loss merely slows.
- **Slow loss:** 4 % between two four-week windows up to half a year apart, lasting 14 days. It is worded as "worth mentioning".
- Two scales are never mixed in the slow comparison. If they differ by 1 %, a cat changing boxes looks like a cat losing weight.
- **Where the limits come from:** 2 % is the most the [2014 AAHA guidelines](https://doi.org/10.5326/JAAHA-MS-6331) advise for a cat on a
  planned diet. The slow warning is there because cats lose weight long before a kidney diagnosis: a median of 8.9 % in the year before
  ([Freeman 2016](https://doi.org/10.1111/jvim.14561)), and 10.8 % over 6 to 12 months against 2.1 % in other cats
  ([Greene 2014](https://doi.org/10.2460/javma.244.3.320)). The 4 % itself is my own choice: I found no published limit. No vet has reviewed
  either. More in [the source notes](../nutrition-sources.md#weight-loss-warnings).
- The arrow beside the weight turns at a change of 1 %, comparing the first and last three weighed days of 15.
- Home Assistant gets the fast-loss warning as **Fast weight loss**, on for as long as the app shows it.

Code: [`weightStatus.ts`](../../packages/api/src/services/pets/weightStatus.ts),
[`slowWeightLoss.ts`](../../packages/api/src/services/pets/slowWeightLoss.ts),
[`WeightDetails.tsx`](../../packages/ui/src/pages/overview/WeightDetails.tsx)

## Admit when the data is poor

![The device list: one box says its scale is unsteady](images/devices.png)

A bad connection can make a scale jump with no cat on it. A wrong number shown with confidence is worse than none.

- A record that never held half the lightest cat's weight for a second is a **scale movement**, not a visit. Ten within an hour
  mark the scale as unsteady for 12 hours.
- Days when the app was off for more than an hour are left out of the comparison. Otherwise a quiet app reads as a quiet cat.
- The Overview repeats the warning next to the numbers it affects.
- After fixing the wiring, **I've repaired the wiring** starts that count again. Ten new movements within an hour bring the warning
  back, and it can be undone for 12 hours. (The demo saves nothing, so there the warning stays.)

Code: [`scaleMovement.ts`](../../packages/api/src/services/litterbox/scaleMovement.ts),
[`appUptime.ts`](../../packages/api/src/services/analytics/appUptime.ts)

## Food in grams a day

![Health: 57 g a day of the main food, and a warning not to feed less without a vet](images/food.png)

A calorie target doesn't say how much to put in the bowl. This divides it by what the main food holds.

- With several complete foods, you choose the main one for each cat. Treats and complementary foods never count.
- It never guesses: a food without calories gets no grams.
- While a cat is losing weight quickly, it says to ask a vet before feeding less.

Code: [`mainFood.ts`](../../packages/api/src/services/nutrition/mainFood.ts)

## Rules for each box and cat

![Biscuit's visit classification: a method, what counts as a squat, and past visits](images/rules.png)

One of my cats doesn't fit "still is a pee, moving is a poop": she wobbles when she pees. So each cat has a page of its own, **Visit
classification**, that holds for every box. Each box keeps its own limits under **Visit rules**.

- **Wobble:** steady is a pee, moving is a poop. The standard.
- **Length:** short is a pee, long is a poop.
- **Length + time before:** as length, but a close call goes by the time in the box before the squat. More than 27 seconds means a poop. Those
  numbers were fitted to one cat too.
- **Length + movement ratio** is an experiment: it weighs the length together with how much of the movement is slow rather than fast. I
  fitted it on 58 visits of one difficult cat, most of them labelled by the length rule and not by a person, so it is unlikely to suit
  another cat.
- With any of the length methods, squats within 2.5 seconds of the cutoff are marked **Please check**: 7.5 to 12.5 seconds to begin with.
- **Try on past visits** shows which visits would change before you save. (Not in the demo, it needs the server.)
- Past visits can be re-scored. Visits a person has reviewed are left alone.
- Each result stores the rules that made it.

Code: [`analyzeVisit.ts`](../../packages/api/src/services/litterbox/analyzeVisit.ts),
[`slowSway.ts`](../../packages/api/src/services/litterbox/slowSway.ts),
[`visitCheck.ts`](../../packages/shared/src/visitCheck.ts),
[`previewLitterboxRules.ts`](../../packages/api/src/services/litterbox/previewLitterboxRules.ts)

## Battery boxes that sleep

![A battery box: asleep, next check-in, battery history and estimate](images/battery-box.png)

My second box runs on a battery and sleeps between visits, so it talks MQTT instead of the ESPHome API.

- It shows as **asleep, next check-in by 8:29 PM**, and as offline only after two missed check-ins.
- Visits recorded while the app was off can arrive later, with their own times, if the broker keeps them.
- The battery chart marks charges and estimates the next one. Below it is what uses the battery: wake-ups and time awake.
- Settings look the same for both boxes. A change for a sleeping box waits at the broker until its next check-in, says so, and can be
  cancelled. The box answers with the change's id, so the app never takes a matching value for an answer.
- What needs the box awake is greyed out, with a switch to keep it awake.
- **Technical readings** has a chart of the chip's temperature, to see whether cold or a busy chip goes with the battery's use.
- **Estimated time remaining** counts to 10 %, and says "Too soon to say" until there is enough use to go by.
- **Clean not noticed?** tells either kind of box that it was scooped. The app then records a scoop too.
- The cats' weights are kept in step between boxes. One that is more than 3 % off the middle of a cat's last three visits is sent that
  weight, but not over one set by hand since her last visit. This hasn't had to send anything on my boxes yet.
- Its Settings can also hold a firmware file until the box wakes up to fetch it, and ask the box to stay awake for a while. The file
  isn't signed, so keep this on a network you trust.
- A box that stays connected can use MQTT too, with the same pages and nothing to wait for. **This part is new:** my mains
  box moved over from the ESPHome API on 30 December 2026.
- The app can send firmware to a connected box too, and says when a new version restarted and the box went back to the old one. My mains box
  doesn't have the firmware for this yet, so it has only been tried in tests.

![A battery box's settings: a change that waits for the next check-in](images/battery-settings.png)

Code: [`boxOrders.ts`](../../packages/api/src/services/litterbox/boxOrders.ts),
[`ConnectedLitterboxController.ts`](../../packages/api/src/services/devices/providers/mqtt/ConnectedLitterboxController.ts),
[`wakeTotals.ts`](../../packages/api/src/services/battery/wakeTotals.ts),
[`catWeightSync.ts`](../../packages/api/src/services/litterbox/catWeightSync.ts)

The messages are described in [`device-signals.md`](../device-signals.md), [`integrations.md`](../integrations.md) and
[`esphome-device-contract.md`](../esphome-device-contract.md). The firmware is on
[my fork of the litterbox monitor](https://github.com/BrianOslinker/esphome-litterbox-monitor/blob/share/mains/docs/SHARED-CHANGES.md).
**The battery box has not passed its full bench test.** It took its first settings change from the app on 31 December 2026, the two
switches for the automatic weights.

## Small fixes that stand alone

Bugs that are also in your `main` (`cdd54a1`). Each branch is one commit on it. They merge without conflicts, one by one and all
together. I ran your checks on a Mac with Node 22: all together, everything passes. One by one, only the `connectionOptions` test fails,
as it does on your `main` there, until the last branch is in.

On your `main` of 31 December (`785056b`) they still merge one by one, except `fix/attach-without-https`: a small conflict in
`EventAttachments.tsx`. I haven't run your checks there.

| Branch                                                                                                              | What goes wrong without it                                                                                          |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [`fix/petlibro-feed-once`](https://github.com/BrianOslinker/cat-health/tree/fix/petlibro-feed-once)                 | PetLibro: manual feeding is retried after a 504, so a meal could be given twice if the feeder had already dispensed |
| [`fix/thingino-odd-hostname`](https://github.com/BrianOslinker/cat-health/tree/fix/thingino-odd-hostname)           | Thingino: a camera with a network name that isn't valid in a URL crashes discovery                                  |
| [`fix/media-lookup-rejection`](https://github.com/BrianOslinker/cat-health/tree/fix/media-lookup-rejection)         | A failed lookup when an activity starts is an unhandled rejection, which stops the app                              |
| [`fix/restore-leftover-journal`](https://github.com/BrianOslinker/cat-health/tree/fix/restore-leftover-journal)     | Restoring a backup leaves the old `-journal` file, which SQLite can apply to the restored database                  |
| [`fix/petkit-stop-polling`](https://github.com/BrianOslinker/cat-health/tree/fix/petkit-stop-polling)               | PetKit: polling starts again after the account manager is shut down                                                 |
| [`fix/thingino-stay-disconnected`](https://github.com/BrianOslinker/cat-health/tree/fix/thingino-stay-disconnected) | Thingino: the heartbeat can start again after a camera is disconnected. Your test for it was marked todo            |
| [`fix/today-past-midnight`](https://github.com/BrianOslinker/cat-health/tree/fix/today-past-midnight)               | A page left open past midnight stays on yesterday                                                                   |
| [`fix/attach-without-https`](https://github.com/BrianOslinker/cat-health/tree/fix/attach-without-https)             | Attaching a file does nothing without https, where `crypto.randomUUID` is missing                                   |
| [`test/mock-device-macos`](https://github.com/BrianOslinker/cat-health/tree/test/mock-device-macos)                 | The `connectionOptions` test fails on macOS. Test code only                                                         |

I found the PetLibro, PetKit and Thingino ones from the code and tests, not on real devices.

These older commits also cherry-pick onto your `main` without the rest:

- [`df88998`](https://github.com/BrianOslinker/cat-health/commit/df889985): read litter box traces past single garbled readings, and
  when something was on the box before the cat.
- [`61665a7`](https://github.com/BrianOslinker/cat-health/commit/61665a7f): go to the login page when a sign-in in front of the app
  (Cloudflare Access, for example) has expired.
- [`d40da21`](https://github.com/BrianOslinker/cat-health/commit/d40da219): demo visits end at their starting weight plus the waste.

## The demo itself

It is the normal interface reading saved answers. `npm run build:demo` fills a temporary database, runs the real server with pretend
devices, saves every answer, and builds a site of plain files. The normal build contains none of it.

Each scene is a recording of its own, so its pages agree with each other. The recorder stops if one warns of more, or
of less, than it should.

Code: [`record-demo`](../../packages/api/src/scripts/record-demo), [`ui/src/demo`](../../packages/ui/src/demo),
[`vite.demo.config.ts`](../../packages/ui/vite.demo.config.ts)
