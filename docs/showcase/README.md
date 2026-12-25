# What I changed in Pet Assistant, and why

I run Pet Assistant for two cats with two litter boxes. This branch is my version. Take code, or just the ideas, and build them
your own way.

**[Try the demo](https://brianoslinker.github.io/cat-health/)**: the real screens with two made-up cats, Biscuit and Pepper. Nothing is
saved. **Try another scene**, in the dark strip at the top, picks what is going on:

- [Health changes](https://brianoslinker.github.io/cat-health/?scene=health), where it starts: Biscuit is losing weight quickly and leaves very little in the box; Pepper's
  changes are slow.
- [Unsteady scale](https://brianoslinker.github.io/cat-health/?scene=scale): the cats are well, and the Bedroom box has a bad connection.
- [Nothing wrong](https://brianoslinker.github.io/cat-health/?scene=well): how quiet it is on an ordinary day.

It starts from `1731eab`, so your later commits aren't in it. I wrote it with Claude's help. The limits below are my choices, tried on two cats, and no vet has checked
them or the wording.

| Idea                                                          | Look at it in the demo                                                                             |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [Say what changed, not only what happened](#say-what-changed) | Overview, both cats                                                                                |
| [Litter box and water page](#litter-box-and-water-page)       | Overview, Litter box, Details                                                                      |
| [Goal weight and weight loss](#goal-weight-and-weight-loss)   | Overview, the weight card                                                                          |
| [Admit when the data is poor](#admit-when-the-data-is-poor)   | [Devices, with the unsteady scale](https://brianoslinker.github.io/cat-health/devices?scene=scale) |
| [Food in grams a day](#food-in-grams-a-day)                   | Health                                                                                             |
| [Rules for each box and cat](#rules-for-each-box-and-cat)     | A box, Settings, Visit rules                                                                       |
| [Battery boxes that sleep](#battery-boxes-that-sleep)         | Devices, Bedroom box                                                                               |

## Say what changed

![Pepper's Overview: more pees than usual, and weight drifting down](images/overview-pepper.png)

Charts show what happened, but I had to work out for myself whether it was normal for that cat. The litter box card now says it in
words, compared with **her own** past.

- Her last 8 weeks of pees a day are compared with all the days before. A change is raised at 2.75 standard deviations and ends at
  half that, so the message doesn't flicker.
- Before 56 good days it says it is still learning. A slow change over weeks is what this finds; it can't spot an emergency.
- So the "call a vet now" note for straining is always there, whatever the numbers say.

Code: [`peeComparison.ts`](../../packages/api/src/services/litterbox/peeComparison.ts),
[`litterSummary.ts`](../../packages/api/src/services/litterbox/litterSummary.ts),
[`LitterBoxCard.tsx`](../../packages/ui/src/pages/overview/components/LitterBoxCard.tsx)

## Litter box and water page

![Biscuit's litter box page: several visits that left little or no pee](images/litter-box-biscuit.png)

One page to look at before calling the vet: when she last went, how much, and whether the boxes can be trusted.

- Visits that left almost nothing are drawn as dashed circles and not counted as pees.
- It marks a long time without a pee: longer than any gap of hers in the last 4 weeks, never under 48 hours, always by 72.
- A visit without a cat is listed with a button to choose one, because it makes somebody's count too low.

## Goal weight and weight loss

![Biscuit's weight page: a goal, a fast-loss warning and the history](images/weight-biscuit.png)

- **Fast loss:** 2 % a week or more, comparing the middle of three weighed days with three about a week earlier. The warning stays
  until the weight comes back or you dismiss it, not when the loss merely slows.
- **Slow loss:** 4 % between two four-week windows up to half a year apart, lasting 14 days. It is worded as "worth mentioning".
- Two scales are never mixed in the slow comparison. If they differ by 1 %, a cat changing boxes looks like a cat losing weight.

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

![Litter box rules, with a preview button and a switch to re-score past visits](images/rules.png)

One of my cats doesn't fit "still is a pee, moving is a poop": she wobbles when she pees. So each cat can be judged by wobble or by
how long she holds still, and each box has its own limits.

- **Preview changes** shows which past visits would change before you save. (Not in the demo, it needs the server.)
- Past visits can be re-scored. Visits a person has reviewed are left alone.
- Each result stores the rules that made it.

Code: [`analyzeVisit.ts`](../../packages/api/src/services/litterbox/analyzeVisit.ts),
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
- Its Settings can also hold a firmware file until the box wakes up to fetch it, and ask the box to stay awake for a while. The file
  isn't signed, so keep this on a network you trust.

![A battery box's settings: a change that waits for the next check-in](images/battery-settings.png)

Code: [`boxOrders.ts`](../../packages/api/src/services/litterbox/boxOrders.ts),
[`wakeTotals.ts`](../../packages/api/src/services/battery/wakeTotals.ts)

The messages are described in [`device-signals.md`](../device-signals.md), [`integrations.md`](../integrations.md) and
[`esphome-device-contract.md`](../esphome-device-contract.md). The firmware is on
[my fork of the litterbox monitor](https://github.com/BrianOslinker/esphome-litterbox-monitor/blob/share/mains/docs/SHARED-CHANGES.md).
**That box has not passed its full bench test, and hasn't been sent a real settings change yet.**

## Small fixes that stand alone

These cherry-pick onto `1731eab` without the rest:

- [`df88998`](https://github.com/BrianOslinker/cat-health/commit/df889985): read litter box traces past single garbled readings, and
  when something was on the box before the cat.
- [`61665a7`](https://github.com/BrianOslinker/cat-health/commit/61665a7f): go to the login page when a sign-in in front of the app
  (Cloudflare Access, for example) has expired.
- [`d40da21`](https://github.com/BrianOslinker/cat-health/commit/d40da219): demo visits end at their starting weight plus the waste.

Two you already have, one way or another:

- Positioning and shrinking a pet photo is [pull request 1](https://github.com/cristianchelu/cat-health/pull/1).
- A visit's weight goes along when you change its cat. Your `bcac91d` fixes the same thing, more thoroughly.

## The demo itself

It is the normal interface reading saved answers. `npm run build:demo` fills a temporary database, runs the real server with pretend
devices, saves every answer, and builds a site of plain files. The normal build contains none of it.

Each scene is a recording of its own, so its pages agree with each other. The recorder stops if one warns of more, or
of less, than it should.

Code: [`record-demo`](../../packages/api/src/scripts/record-demo), [`ui/src/demo`](../../packages/ui/src/demo),
[`vite.demo.config.ts`](../../packages/ui/vite.demo.config.ts)
