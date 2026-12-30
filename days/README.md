# Daytint

A home screen widget for Android (12 or later) that asks one thing: how was your day, 1 to 10? One tap on a number saves it. A note is optional. The year fills up with colour, from deep red to deep green.

- **Tap a number** to rate today. Tap another one to change it.
- **Tap the button next to the date** (or the chosen number again) to write why. The note is saved however you leave it.
- **Make the widget taller** and the year appears below the numbers. Tap the year for the overview.
- **Forgot yesterday?** The widget offers it while today is not rated yet. Any other day: tap it in the overview.
- **After every month and year** the widget says that the recap is ready. All of them can be looked up at any time.

A day ends at four in the morning, so a rating given in bed after midnight still counts for the day before.

## Private

The app has no internet permission, so the diary cannot leave the phone through it. Android's own backup may keep an encrypted copy in the owner's Google account. "Save a copy" in the overview writes the diary to a table (CSV) that "Restore" reads again.

## Build

Needs JDK 17 or later and the Android SDK.

    ./gradlew testDebugUnitTest
    ./gradlew assembleRelease

The release is only signed if `DAYTINT_KEYSTORE` (path) and `DAYTINT_KEYSTORE_PASSWORD` are set. **Keep that key:** Android installs an update over the old version, with the diary intact, only if it is signed with the same one. It does not belong in this public repository.

`daytint.apk` is the built app. To get pictures of the widget in all sizes and of the screens, see `Shots.kt`.

## Where things are

`Face.kt` decides what the widget says, `WidgetViews.kt` draws it, `TapReceiver.kt` takes the taps, `DayActivity.kt` is the note sheet, `YearActivity.kt` and `MonthActivity.kt` are the overviews, `Diary.kt` is the database.
