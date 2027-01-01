# Everything that differs from your main

My version against your `main` at `cc5d279`, as of 1 January 2027. All of yours is merged in. The [guide](README.md) explains the
main ideas, with pictures; this is the full list, apart from small wording and spacing changes.

**New** isn't in yours. **Changed** works differently from yours. **Fix** corrects something.

## Overview

| Kind    | What                                                                                                                                                            |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New     | Litter box card: the last pee and poop, a chart of recent days, and pees compared with the cat's own past                                                       |
| New     | Warnings on the cards and a mark on the cat's picture: fast or slow weight loss, very small pees, repeated squats, a long time without a pee, an unsteady scale |
| Changed | Weight card: how far off the goal, and an arrow that turns at 1 % between the first and last three weighed days of 15                                           |
| Changed | Cards share one layout, and a tap anywhere on Weight or Litter box opens its page                                                                               |
| New     | A setting to hide the Log food button                                                                                                                           |

## Litter box page

| Kind    | What                                                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Changed | Your page now starts with a summary and warnings, then daily count and urine volume, and says whether each box can be trusted |
| New     | Repeated squats: two over 10 s within 48 hours that each left under 15 g may be straining                                     |
| New     | A "poop" that left next to nothing is mentioned too, as straining can look like one                                           |
| New     | Visits without a cat are listed, with a button to choose one                                                                  |
| New     | Daily average of urine, folded away and marked as an experiment                                                               |
| New     | "Straining to pee? Call a vet" is always there                                                                                |

## Weight and food

| Kind | What                                                                                               |
| ---- | -------------------------------------------------------------------------------------------------- |
| New  | Weight page: every weigh-in coloured by box, 30 days, 90 days or all, and the goal edited in place |
| New  | Fast loss and slow loss, each with a warning you can dismiss                                       |
| New  | Food in grams a day, from a main food chosen for each cat                                          |

## Telling pees from poops

| Kind     | What                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| New      | Rules for each box, and a method for each cat: wobble, length, length + time before, or length + movement ratio                     |
| New      | Try rules on past visits before saving, and re-score only one cat's visits                                                          |
| New      | **Please check** on close calls, and on visits where the cat held still but nothing was weighed                                     |
| Changed  | "Looks right" confirms the whole event, readings included, so a re-score leaves it alone                                            |
| Changed  | Each result stores the rules that made it                                                                                           |
| Changed  | A single garbled reading is dropped, and the cat is weighed from what was on the box when it got in, a refill included              |
| New      | A scale movement with no cat is told apart from a visit                                                                             |
| Fix      | A visit split by the box's timeout: a cat still inside isn't saved as waste, and the visit is judged again once its waste is known  |
| Left out | Your scoring of cats no known weight fits. On my recordings it changed 32, among them refills and test weights, nearly all to a pee |

## Devices

| Kind    | What                                                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| New     | Battery litter boxes over MQTT that sleep between visits: check-ins, settings that wait for the box, Stay awake                                       |
| New     | Battery history, use a day and an estimate of the time left                                                                                           |
| New     | A chart of the chip's temperature, under Technical readings                                                                                           |
| New     | Firmware files held in the app until the box fetches them, or sent to a connected box. My connected box can't take them yet                           |
| New     | A connected litter box over MQTT, and a command to move one there with its history. My mains box uses it since 30 December 2026                       |
| New     | Warnings for a silent, faulty or unsteady scale, and a button for after a repair                                                                      |
| New     | "Clean not noticed?" tells the box about a scoop it missed                                                                                            |
| New     | Up to five cats from a litter box over MQTT, and its chip temperature, measured box weight, scale wobble and litter added                             |
| New     | Asks when the empty box or full litter weight no longer fits, and has switches to let the box correct them itself. It still asks with the switches on |
| New     | Each visit keeps the scale's calibration and the box's settings, in your `provider_data`                                                              |
| Fix     | A waiting update gives way to a firmware put on the box by hand                                                                                       |
| Changed | One page layout for every litter box, with its settings, cats' weights and calibration gathered in your Settings tab                                  |
| Changed | Cats' weights are kept in step between boxes, from the middle of the last three visits. A box with cats linked to it uses your sync instead           |

## MQTT and Home Assistant

| Kind    | What                                                                                           |
| ------- | ---------------------------------------------------------------------------------------------- |
| New     | The broker can keep messages while the app is off. Commands it held are never carried out late |
| New     | A visit recorded without a clock is marked as having an uncertain time                         |
| New     | Home Assistant gets **Fast weight loss**                                                       |
| Changed | Its count of urinations leaves out those that left next to nothing                             |

## Smaller changes

| Kind    | What                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Changed | "Pee" and "poop" throughout instead of the longer words                                                                         |
| New     | A "Page not found" page                                                                                                         |
| Fix     | Nine fixes and a login page fix that you can take alone: [Small fixes that stand alone](README.md#small-fixes-that-stand-alone) |

## Database

Seven migrations of mine, none of them in yours: `litterbox_rules`, `device_firmware`, `battery_history`, `battery_drift`, `battery_rate`,
`box_order` and `battery_temperature`. A database that has them won't open in your version, so try this branch on a copy.

## Firmware

The litter box firmware has [a list of its own](https://github.com/BrianOslinker/esphome-litterbox-monitor/blob/share/mains/docs/SHARED-CHANGES.md).
