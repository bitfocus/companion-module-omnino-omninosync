# OmninoSync

Control OmninoSync from Bitfocus Companion and Stream Deck: fire and follow cues, watch countdowns, run the screens' volume, brightness and blackout, and see server and screen health on your buttons.

## Requirements

- **Companion 4.2 or later.** The module uses module API 1.14, which Companion supports from version 4.2.
- The matching OmninoSync server. Against an older server the module still connects and fires cues, but anything the server cannot do says "needs a newer OmninoSync server" (see [Messages](#messages)) and its presets are not offered.

## Setting up

1. In the OmninoSync Dashboard, open **Settings > Show Control**.
2. Turn on **Companion API**, note the **WebSocket Port** (default 8001) and set a **Passcode**.
3. In Companion, add the **Omnino: OmninoSync** connection and enter the **Server IP**, **WebSocket Port** and **Passcode**.

The connection turns green once the server accepts the passcode and is the server in control. A connected server that is not in control shows a warning instead (see [Messages](#messages)). With no passcode entered, Companion does not try the server and the connection shows **"Enter the passcode"**.

**Which IP to enter.** The server's address on the network Companion is on. When the Show Control interface in the Dashboard is **All Interfaces**, any of the server's addresses on that network works. Otherwise use the address of the interface chosen there.

**What restarts the server.** Turning Companion API on or off, or changing its port or interface, **restarts the OmninoSync server**, and the screens reconnect: do it before doors. Setting or changing the passcode restarts nothing.

**Changing the passcode.** A passcode changed in the Dashboard takes effect at once (the Dashboard asks first while Companion API is on): every Companion is disconnected and shows "Primary server refused the passcode" until you enter the new one in the connection's settings. Companion does not retry a refused passcode by itself: **save the connection again to retry**, also when the passcode in it is already the right one (for example after the Dashboard's passcode was changed back).

**Backup server (optional).** If you run a backup OmninoSync server, turn on **Companion API** and set a passcode on the backup's own Mac as well: the backup does not copy these settings from the primary. Then enter its IP, port and passcode under **Backup server** (leave the backup passcode empty when it is the same as the primary one). Companion connects to both servers and sends show commands only to the one in control, never to both. Select, Lock and Unlock go to both. See [Primary and backup servers](#primary-and-backup-servers). Changing only the backup's settings leaves the connection to the primary server alone, and the reverse.

**Other settings.**

- **Offline after (seconds without state)**, default 5: the server sends its state every second; with none for this long, the connection counts as lost and the buttons show the [offline display](#offline-display).
- **GO guard (ms, 0 = off)**, default off: see [Safer GO](#safer-go-the-go-guard-and-hold-presets).
- **Cue list page size** and **Cue list pages follow standby**: see [Cue list pages](#cue-list-pages).
- **Offline text**, default `OFFLINE`: what cue names read while the connection is lost.

**Security:** the Companion connection is not encrypted. Keep it on the show-control network, not a guest or public network, and use a passcode nobody else knows.

## Cues, GO and FIRE

- **GO** fires the cue on **standby** (the one `standby_cue` shows), and standby moves on to the next cue.
- If the cue a GO fired did not run (for example its content is missing on the server), the button reports a failure, but **standby has already moved on**: the reply says where it is now. To try that cue again, use **Go Cue Number** (FIRE) or **Go Cue**, not GO: GO would run the next cue.
- **Go Cue Number** fires the cue **at that row** of the cue list. Rows shift when cues are reordered in the Dashboard, so a fixed "Q3" button may fire a different cue after an edit. The **Go Cue Number** presets (`GO CUE #`, followed by the stack's name on a stack's own) start with no cue number: fill it in (or press learn) after dragging one in. Until then a press is refused, never a GO of row 1.
- **Go Cue** fires a cue you pick by name. It follows the cue itself wherever it moves, so it is the safe choice for fixed buttons.
- **Set Standby** and **Set Standby Cue** move standby without firing anything.
- **Reset to Top** puts cue 1 on standby, and works only on a **stopped** cue stack (it is refused while the stack plays, because it would also cancel its Waits and auto-follows). During a show, use Set Standby to row 1: that is what the **Set First Cue** presets do.
- Number fields (Go Cue Number, Set Standby, volume and brightness levels) accept a variable, e.g. `$(internal:custom_cue)`. A cue number that is not a whole number (`1.5`, typed or from a variable) is refused ("Cue number must be a whole number"), and so is one beyond the cue list ("Cue number must be between 1 and _n_"), without sending anything: it is never rounded to a row. A level outside 0 to 100 is refused ("Enter a level between 0 and 100"), never rounded into range.
- The **learn** button of Go Cue Number, Set Standby, Go Cue, Set Standby Cue, Set Volume, Set Brightness and Set Global Cue Buffer fills in the current standby cue, level or buffer.

## Focus and lock

The **Focus** actions drive the **focused cue stack**: the stack focus is **locked** to, or else the stack **selected** in the Dashboard or with **Select Cue Stack**. **Cue Stack Focus Lock** pins the Focus actions to one stack whatever is selected; **Cue Stack Focus Unlock** releases it. With no stack selected or locked, the server refuses Focus actions ("No stack focused").

The server remembers focus and lock across a restart. A focus from another event, or on a deleted stack, is dropped and never fires.

## Pause and Resume

Companion's **Pause** freezes the stack's video, its countdowns, its Waits and its auto-follow until **Resume**; images and colours stay on the screens. Nothing moves on by itself while paused. A **Pause cue** inside a cue list is something else: it ends that stack's countdowns.

The **Pause/Resume** toggles pause when anything of the stack (or, for Global, of any stack) is playing, and otherwise resume what is paused (Global: as Global Resume does). A stopped stack refuses the toggle. The toggles need a server that reports the paused state.

**Global Resume** releases every pause, except on the screens a **Pause cue** in the show's own cue list holds. Those stay paused, in any group, locked to a stack or not, and screens in no group too. The reply names what it left held.

To release those screens, resume the stack **whose video is held** on them: **Cue Stack Resume** for that stack, or **Focus Resume** with that stack in focus. It may not be the stack the Pause cue is in: a Pause cue can also hold another stack's video.

## Primary and backup servers

With a backup server configured, Companion watches both and routes every show command to the server in control:

- The server that says it is in control gets the commands. If both say so, the one the screens follow (the newer claim) gets them, the primary on a tie, and **Two Servers In Control** lights. An older server that says nothing about control counts as in control.
- Show commands are never sent to both servers, and never resent to the other one after a failure.
- Companion keeps the other server's focus and lock the same as the server in control's, including changes made in that server's Dashboard. The cost: a focus chosen in the backup's own Dashboard is overwritten while the primary is in control.
- **At a failover**, Companion puts the old server's focus and lock on the server now in control **once, at the switch**, so Focus GO fires the stack you were looking at. A focus or lock chosen on that server afterwards (in its Dashboard, say) is kept: the Focus buttons show, and Focus GO fires, what that server has.
- That copy is made only when commands switch straight from the server in control to the other one, within **Offline after** plus 3 s of the last state of the server in control. It is not made after Companion was cut off from both servers for longer than that (Companion's own network was down, say), nor for a server added or changed in the connection's settings after the one in control was lost: the focus chosen on the server now in control stands.
- If no server is in control, commands go to the primary (or to the backup while the primary is offline), which refuses them with its own reason. Taking control is done in the Dashboard.

## Safer GO: the GO guard and hold presets

- **GO guard** (connection setting, off by default): a second GO, FIRE or Go Cue on the same cue stack within that many milliseconds is ignored ("GO ignored: pressed again within … ms"), and so is a stack GO right after a Global GO or the reverse. GO on two different stacks in quick succession is not blocked. Nothing else is guarded.
- **Hold presets** run their action only if the key is still held after a delay, so a brush of the key does nothing: **Hold GO** (1 s) and **Hold STOP** (0.5 s), next to the instant ones.
- **Stream Deck+ dial pushes are always held** (0.5 s): a push is easy to make while turning.
- **Every Blackout preset** (each group and All screens), **Mute All screens**, **All screens: Unmute**, **Identify All screens** and the System Status **Auto-Distribute on/off** tile are held for 1 s: they change a whole room at once (in a show with one group, that group's Blackout is the whole room; All screens: Unmute brings the sound back on every screen at once), and auto-distribute mid-show loads the screens' network. A group's own **Mute** and **Identify** are a single press.

## Screens

Screen actions take a screen group, or **All screens** (always listed last; a new action starts on the first group, or on All screens in an event with no groups). **All screens** is every screen of the active event, **including screens that are in no group**: Blackout, Set Volume, Volume Up/Down, Mute, Set Brightness, Brightness Up/Down and Identify reach them too.

- **Set Volume / Set Brightness**: a level from 0 to 100 % with a fade. **Volume Up/Down / Brightness Up/Down**: a step in % (-100 to 100). Brightness is the screen backlight; Google TV Streamers ignore it.
- **Mute**: mute, unmute or toggle. Unmute restores the level each group had before it was muted, and only for groups that were muted; a group nobody muted is not touched. Mute on All screens also mutes the connected screens in no group; a level set on such a screen afterwards (from Companion, a cue, or the Dashboard's volume) ends its mute, so Unmute All never puts an older level back over it.
- **Mute All lights** (the Mute All key, the Screens Muted feedback on All screens, the All volume dial) when every screen is muted: every group with screens, and every connected screen in no group. A group with no screens is never muted and does not count. Lit, the held toggle (and the All volume dial's held push) unmutes; unlit, it mutes. A group's Mute key and its volume dial light the same way when that group is muted. Next to Mute All, the **All screens: Unmute** preset, held 1 s, unmutes everything whatever the key shows.
- A step or Mute of a group starts from the level Companion, the Dashboard or a cue last set; else from the group's join level (the volume or brightness it gives screens that join it, when it has one); else from the mean of what its connected screens report; else from the mean of the levels its registered screens last reported. It never starts from a made-up 100 %: a group with no screens and no level known is left alone, and the reply says "_group_: no level known yet, nothing changed".
- **Volume Up or Down on a muted group** starts from 0 and ends the mute: a step of +10 gives 10 %. The level from before the mute is then forgotten, and Unmute no longer brings it back. To get the old level back, unmute first, then step.
- Levels set from Companion are kept by the server for screens that join later. They are not copied to a backup, and are forgotten when the server restarts; the level variables then show the group's join level if it has one, else what its connected screens report.
- **Blackout** fades the screens to black (default 2 s) and **first stops only the timers that would light a blacked-out screen again**: the Waits, auto-follows, Goto pre-waits and play-next-cue videos whose next cues would light one. A play-next-cue video that was on a group that goes black never moves on by itself, even to a cue for another room: where it still shows, it plays to its end and its stack then waits for GO. The reply names those stacks. Every other timer keeps running, so another room's sequence goes on. Groups locked to or showing a module are left alone (guests' sessions would break), and the reply says so. **To come back from a blackout**, GO the cue on standby, or FIRE (Go Cue Number) the cue that was showing.
- **Identify** puts the connected screens into identify mode until you turn it off. The Identify preset is a toggle that lights while screens are identifying.
- **Operator Menu** turns the screens' operator menu on or off, and can turn its passcode protection on (the event needs a menu passcode set in the Dashboard). Turning the protection off, and the passcode itself, stay in the Dashboard.

## Cue list pages

**Cue List Slot** buttons show a page of a cue stack's cues, `Cue list page size` at a time. A slot press **puts that cue on standby**; GO then fires it. Firing on press is an option of the action ("Fire the cue at once"), and goes through the GO guard; no preset fires from a slot.

A slot press that cannot work is refused and says why in `last_result` (and Last Command Refused lights): "No stack focused", "That cue stack is no longer in the show", "Stack not found: _name_", or a slot number outside the page ("Slot must be between 1 and _n_ (the cue list page size)"). With no connection it is reported **not sent** ("Not connected to OmninoSync; nothing was sent"), as a GO is. A slot with no cue in it does nothing.

**Cue List Page** says why in the same way when it has no stack to turn a page of, and is reported not sent with no connection.

With **Cue list pages follow standby** on, the page turns to the standby cue when standby leaves the page shown, but never within 3 s of a slot press, so the cue under your finger does not change. **Cue List Page** turns the page by hand (next, previous, or back to standby); after that the page stays where you put it until you go back to standby.

## Actions

- **Global**: Global GO, Global STOP, Global Pause, Global Resume, Global Pause/Resume, Global Next, Global Previous, Global Go Cue Number.
- **Cue stack** (one stack you pick): Cue Stack GO, STOP, Pause, Resume, Pause/Resume, Next, Previous, Go Cue Number, Go Cue, Set Standby, Set Standby Cue, Reset to Top.
- **Focus** (the focused stack): Focus GO, STOP, Pause, Resume, Pause/Resume, Next, Previous, Go Cue Number, Set Standby, Reset to Top.
- **Cue list**: Cue List Slot, Cue List Page.
- **Focus lock**: Cue Stack Focus Lock, Cue Stack Focus Unlock, Select Cue Stack.
- **Modules**: Module Enable, Module Disable, Module Enable/Disable. Enable and Enable/Disable list only the modules your licence includes; Disable lists every module, and your licence never stops it.
- **Screens**: Set Volume, Volume Up/Down, Mute, Set Brightness, Brightness Up/Down, Blackout, Identify, Operator Menu.
- **Server settings**: Set Global Cue Buffer (200 to 3000 ms; a value outside is clamped and the reply says so), Set Auto-Distribute (on or off as ticked, or toggle; a new action starts as **off**, since auto-distribute mid-show can load the screens' network).

Stack, group and module options store the item's id, so renaming a stack, group or module in the Dashboard does not break a button's action.

**Stack, group and cue buttons belong to the event they were made in.** In another event (even one with the same names), or once their stack, group or cue is deleted, a press is refused and nothing is sent: "That cue stack is no longer in the show", "That screen group is no longer in the show" or "That cue is no longer in the show". A button never fires another stack because it has the same name.

**Module buttons work in every event.** Modules belong to the server, not to an event. The button follows its module, and turns it on or off for the event that is active. A press is refused ("That module is no longer in the show") only once the module was deleted, or the server no longer offers it.

## Feedbacks

- **Playback**: Focused Cue Stack Playing / Stopped / Paused; Any Cue Stack Playing, All Cue Stacks Stopped, Any Cue Stack Paused; Cue Stack Playing / Stopped / Paused; Cue Stack Focused (lock first); Cue Stack Focus Locked to This Stack; Cue Stack Focus Locked; Cue Stack Not In Show (button text) (see [NOT IN SHOW](#not-in-show)).
- **Standby and countdowns**: Cue on Standby (flashes), Countdown Below, Countdown Ending (flashes), Countdown Progress Bar (at the bottom edge or the top; on a key without Companion's top bar it lies a little further in, over the last line of a long text). Countdowns of a looping video are ignored by default (a loop "ends" every cycle).
- **Cues**: Cue Is On Standby / Running, Cue List Slot Is On Standby / Running, Cue Name on Button (the cue's current number and name, with a word before them and the stack's name if you like, or CUE NOT IN SHOW), Cue Type Colour, Cue Type Is.
- **Connection and control**: Server Connected, Server Lost (flashes), Server Not In Control, Backup Server In Control, Two Servers In Control, Last Command Refused (for a few seconds after a command was refused, not supported, not sent or not answered), Server Needs Updating.
- **Screens**: Screens Offline, Screen Battery Low, Screens Identifying, Screens Blacked Out (All screens: every group with screens), Screens Muted (All screens: every screen muted, as Mute All leaves them), Volume/Brightness Bar, Screen Group Not In Show (button text).
- **System**: Device licences nearly used up (>90%), Module Enabled, Module Not In Show (button text), Content Distribution Running, Content Distribution Failures, Auto-Distribute On, Operator Menu On.

## Variables

Variables use the connection's label, `omninosync` by default, e.g. `$(omninosync:focus_standby_cue)`.

**Ids from names.** The ids of per-stack, per-group and per-module variables are made from their **names**. Every character other than A to Z, a to z and 0 to 9 becomes `_`:

- "Main Stage" gives `stack_Main_Stage_standby_cue`.
- Accented letters and letters of other alphabets become `_` too: "Café 2" gives `stack_Caf__2_standby_cue`.
- Most emoji count as two or more characters, so they give two or more `_`.
- A name with none of these letters or digits, such as one in Chinese or Arabic, gives `id_` and the first 8 characters of the item's id: `stack_id_8f2a1c00_standby_cue`.
- Names that would give the same id, such as "Lobby & Bar" and "Lobby + Bar", each get a short suffix, the first 6 characters of the item's id: `stack_Lobby___Bar_8f2a1c_standby_cue`.

The variable list of the connection in Companion shows every id as it is now: copy it from there.

**Two of the same name.** Two stacks, groups or modules may have the same name. The module then adds the first 6 characters of each one's id to the name wherever it shows it, in the lists, on the presets and in `focused_stack` and the like: "Main Stage (8f2a1c)" and "Main Stage (1b2c3d)", with `stack_Main_Stage_8f2a1c_standby_cue` and so on for their variables. This does not depend on their order in the Dashboard. A button made while there was only one still acts on that one. STOP, MUTE and the like keep their text; a button that shows a variable reads [NOT IN SHOW](#not-in-show), as the ids of the variables have changed. A name of its own for each is easier to read on a key. An older OmninoSync server cannot tell two stacks or two modules of the same name apart, so a press for either is refused ("More than one cue stack is called ..."), and nothing is sent.

**`$(` in a name** is shown as `$ (`, on every button and in every variable, so that Companion does not fill it in.

**When the ids change.** Renaming a stack, group or module in the Dashboard renames its variables. So does adding or deleting another one whose name gives the same id: both have the suffix as long as there are two. Text that uses the old ids shows `$NA`. Actions and feedbacks keep working, because they store the item's id. The preset buttons say so themselves: see [NOT IN SHOW](#not-in-show).

**`$NA`.** If Companion starts while the server cannot be reached, buttons that show a variable of one stack, group or module show Companion's `$NA` in its place until the first connection, because the module learns their names from the server. The others (STOP, MUTE and the like) show their text, and **Go Cue** buttons read `GO` and `OFFLINE`. The level, battery and offline count of a group also read `$NA` on an older server that does not list its screen groups.

**Values on buttons: `_display`.** A variable with no value is blank: a level nobody has set or reported yet, the lowest battery when no screen runs on battery, most values while offline. On a button that would leave a lone `%`. So the values the presets show have a second variable for button text, with `_display` at the end: the same value with its unit, or `--` when there is none. For example, `group_Tables_volume` is `60` or blank, and `group_Tables_volume_display` is `60%` or `--`. These have one:

- `seconds_since_update`, `server_version`, `controlling_server`, `last_result_status`
- `screens_offline`, `screens_lowest_battery`, `distribution_progress`
- `global_buffer_ms`, `auto_distribute`, `operator_menu`
- each group's `volume`, `brightness`, `offline` and `lowest_battery`, and each module's `state`

In triggers and expressions, use the variable without `_display`: it is always the bare value or blank. Companion counts a blank as 0 when it compares or adds, so `$(omninosync:screens_lowest_battery) < 20` is also true while no battery is known. Use the **Screen Battery Low** feedback instead, or add `&& $(omninosync:screens_lowest_battery_display) != '--'`.

A blank cue name means that there is no such cue, for example nothing on standby. A blank `locked_stack` means that focus is not locked.

**Connection and control**

- `connection_status`: connected, connecting, offline, passcode refused or not configured
- `seconds_since_update`: seconds since the last state from the server
- `server_version`, `api_version`
- `server_role` (primary or backup), `in_control` (yes or no), `controlling_server` (primary or backup), `control_state`, `not_in_control_reason`, `peer_status` (the primary/backup sync status)
- `main_link_status`, `backup_link_status`: each server's own connection status (`main_link_status` shows "passcode refused" even while commands go to the backup)

**Playback and focus**

- `playback_state`: playing, paused or stopped (any cue stack)
- `focused_stack`: the stack the Focus actions drive (the locked one, else the selected one)
- `selected_stack`: the stack selected in the Dashboard or with Select Cue Stack, whether or not focus is locked
- `focus_target` (the same as `focused_stack`), `locked_stack`, `transport_mode` (`locked: <stack>` or `following`)

**The focused stack (`focus_*`) and each stack (`stack_<stack>_*`)**, the same set:

- `current_cue`, `current_cue_index`: the last cue fired
- `standby_cue`, `standby_index`: the cue GO fires
- `next_cue`, `next_cue_index`: the cue after standby
- `current_type`, `standby_type`: the cue type (playback, image, colour, wait, …)
- `up_1` … `up_5`: the five cues after standby, as `Q<number> <name>`
- `cue_count`
- `video_time`, `wait_time`: countdowns as MM:SS (H:MM:SS from an hour), rounded up, so `00:00` means finished; `--:--` when idle
- `video_time_s`, `wait_time_s`: the same in whole seconds, rounded up
- `video_total`, `wait_total`: the length; `video_progress`, `wait_progress`: 0 to 100
- `playback_state`: playing, paused or stopped
- `page` (`<page>/<pages>`, or `--` with no cue list to show) and `slot_1` … `slot_<page size>`: the cue list page

**Last command**

- `last_command`, `last_result` (the server's reply, or why nothing was sent), `last_result_status` (ok, warning, refused, not supported, not sent or no answer), `last_result_code`

**Screens and health**

- `screens_total`, `screens_connected`, `screens_offline`: the screens in groups; `screens_ungrouped`: the connected screens in no group
- `screens_identifying`: every screen identifying, in a group or not
- `screens_low_battery` (below 20 %), `screens_lowest_battery` (%), `screens_lowest_battery_screen`: of the connected screens in groups that are running on battery (not charging or plugged in)
- Each group, `group_<group>_*`: `volume`, `brightness` (%), `muted` (yes or no), `level_source`, `screens`, `connected`, `offline`, `lowest_battery` (%), `showing` (the cue type on screen). `level_source` reads `set` when the group has a level set by Companion, the Dashboard or a cue, or a join level; `reported` when only its connected screens' reports are known; and is blank when neither is.
- `licences_used`, `licences_available`, `licences_display` (in use/available, for button text: `--` while offline), `connected_devices`

**Content distribution.** Two units, named in the ids: screens, and transfers (one file to one screen, so 2 files to 48 screens is 96 transfers).

- `distribution_active` (yes or no), `distribution_screens_receiving`, `distribution_screens_waiting`
- `distribution_transfers_done`, `distribution_transfers_failed`, `distribution_transfers_total`, `distribution_progress` (0 to 100). The counts stay readable after a round ends, until the next one starts.

**Modules and settings**

- `module_<module>_state`: enabled or disabled in the active event, or `needs <licence>` when your licence does not include it
- `global_buffer_ms`, `auto_distribute` (on or off), `operator_menu` (on, on (passcode) or off)

## Offline display

While Companion cannot reach the server in control, stale cue names would be the most dangerous thing a button could show, so:

- cue names (`*_cue`, `up_*`, `slot_*`) read the **Offline text** (`OFFLINE` by default), and a **Go Cue** button reads its own words and that text, `GO` and `OFFLINE`, not the cue's number and name;
- countdowns read `--:--`, and cue list pages `--`;
- numbers, levels and the other values are blank, and `--` on the preset buttons (see [Variables](#variables));
- playback states read `offline`;
- a button that reads [NOT IN SHOW](#not-in-show) goes on reading it;
- every feedback is off, except Server Connected, Server Lost, Server Not In Control, Two Servers In Control, Last Command Refused, Cue Name on Button and the NOT IN SHOW ones. A GO pressed while the connection is down is reported as "not sent", and that still shows.

The **Server Lost** feedback flashes while a configured server cannot be reached; `seconds_since_update` keeps counting.

## NOT IN SHOW

Every preset button aimed at one stack, group or module is made for that one item, under the name it had. When the button no longer fits, it reads **STACK NOT IN SHOW**, **GROUP NOT IN SHOW** or **MODULE NOT IN SHOW** on grey. That is when:

- the stack, group or module was **deleted**, or the server no longer offers the module;
- **another event** is active, even one with the same names, or no event is active. This is for stacks and groups only: module buttons work in every event;
- the stack, group or module was **renamed**;
- **another one whose name gives the same variable ids** was added or deleted (see [Variables](#variables)). Only the buttons that show a variable of their item do this: a cue, a countdown, a level, a state. STOP, MUTE and the others stay as they are.

A second stack, group or module of the **same name** does not make STOP, MUTE and the others read it either: such a button still belongs to the one it was made for (see [Variables](#variables)).

**What to do:** drag the preset in again from the stack, group or module as it is now.

**What a press does:** in the first two cases it is refused and nothing is sent. After a rename or a change of the variable ids, it still acts on the same stack, group or module as before.

**Which buttons:** every button of **Cue Stack: _name_**; a stack's slots, page keys and dial, and its **Lock to** button; every group button under **Screens** and each group's volume dial; each module's on/off button. Buttons for the focused stack or for All screens follow whatever the show has, and never read it.

**While Companion is offline**, a button keeps what it last read: one that read NOT IN SHOW still does. Before the first connection none does.

**On an older server** that does not list its screen groups, the group buttons do not read it, since nothing says that a group is gone. A press says that it needs a newer server.

**CUE NOT IN SHOW.** A **Go Cue** button from the **Cues** presets is aimed at one cue, not at its stack. It shows the cue's current number and name (`GO Q3 Opening film`, with the stack's name between them in a show with more than one stack), so the cue may be renamed or moved. Once the cue is deleted, or another event or no event is active, the button reads **CUE NOT IN SHOW** and a press is refused ("That cue is no longer in the show"). While Companion is offline it reads `GO` and `OFFLINE`, as the cue may be renamed or moved meanwhile.

**On your own buttons**, add **Cue Stack Not In Show (button text)**, **Screen Group Not In Show (button text)** or **Module Not In Show (button text)** as the last feedback:

- Pick the stack, group or module.
- Enter its name exactly as it is now, or `(no name)` if it has none.
- Only if the button's text uses its variables, also enter their key: the part of the id that comes from the name, such as `Main_Stage` in `stack_Main_Stage_standby_cue`.

A field left empty is not compared. On All screens the feedback is never on.

## Presets

Presets appear for what the connected server can do; an older server gets no button that could only say "needs a newer OmninoSync server". Their texts have the size **Auto**, so a long name is made smaller, not cut off. The Global buttons say **ALL**, the buttons of one stack or group name it, and the focused stack's (GO, STOP, NEXT, …) name none.

- **Global**: GO, Hold GO, STOP, Hold STOP, Pause/Resume, Pause, Resume, Next, Previous.
- **Cue Stack (Focused)**: GO (shows the standby cue, flashes while a cue is ready, turns amber 30 s and red 10 s before the end of a countdown, with a progress bar), STOP, Pause/Resume, Next, Previous, standby and next cue displays, video and Wait time, Set First Cue, Go Cue Number (`GO CUE #`: enter the cue number before use; rows shift when cues are reordered), Coming Up 1 to 5.
- **Cue Stack Focus Lock**: Unlock, and Lock to each stack.
- **Cue Stack: _name_**: for each stack, GO, STOP, Pause/Resume, Next, Previous, standby cue display, video and Wait time, Select, Lock, Set First Cue and Go Cue Number (`GO CUE #` and the stack's name). They belong to the event they were made in, and read STACK NOT IN SHOW when they no longer fit it (see [NOT IN SHOW](#not-in-show)).
- **Cues: _name_**: one Go Cue button for each of the first 64 cues of each stack (`GO`, the cue's number and its name), coloured by the cue's state.
- **Cue List Pages**: slots and page keys, for the focused stack and for each stack.
- **Stream Deck+ Dials**: Focus standby (turn to move standby, hold the push for GO), each stack's standby, Volume per group and All (turn for ±5 %, hold the push to mute or unmute; lit red while muted, as the Mute keys), Brightness All (turn only).
- **Screens**: for each group and for All screens, Volume up/down, Mute, Brightness up/down, Blackout, Identify, Screens offline, Lowest battery; **All screens: Unmute** next to Mute All; Operator Menu on/off. Every Blackout, Mute All screens, All screens: Unmute and Identify All screens are held 1 s. A group's buttons belong to the event they were made in, and read GROUP NOT IN SHOW when they no longer fit it.
- **Modules**: an on/off button for each module your licence includes. It works in every event, on the event that is active, and reads MODULE NOT IN SHOW when the module was deleted, is no longer offered by the server, or was renamed.
- **System Status**: Connection, Seconds since update, In Control, Server version, Licences, Distribution progress, Auto-Distribute on/off (held 1 s), Global cue buffer, Last result.

## Messages

- **"… needs a newer OmninoSync server (this one is _version_). Update OmninoSync."**: the connected server does not have that command or the information the action needs, whether or not the button's stack, group or cue is in its show. Nothing was sent. Update the OmninoSync server to the version that matches this module.
- **"More than one cue stack is called '_name_', and this OmninoSync server cannot tell them apart. Rename one of them"** (or module): an older server finds a stack or module by its name alone, and would have used the first of that name. Nothing was sent.
- **"Enter the passcode"** (connection status): no passcode is entered in the connection's settings, so Companion does not try the server. Enter the Companion API passcode set in the Dashboard.
- **"Primary server refused the passcode"** (connection status): the primary server did not accept the passcode in the connection's settings, usually because it was changed in the Dashboard. Enter the new one and save. Companion does not retry by itself: save the connection again to retry, even with the same passcode. With a backup configured and in control, commands go to the backup meanwhile, but fix the passcode rather than taking control on the backup. **"Backup server refused the passcode"** is the same for the backup.
- **"Too many wrong passcodes"**: the server is refusing this Companion for a while after wrong passcodes; the module retries by itself after the wait the server gives.
- **"Connected, but this server is not in control"**: commands reach a server that will refuse them; take control in the Dashboard if that is intended.
- **"Two servers say they are in control"**: both servers claim control; commands go to the one the screens follow. Resolve it in the Dashboard.
- **"Not connected to OmninoSync; nothing was sent"**: the press never left Companion.
- **"That cue stack is no longer in the show"**, **"That screen group is no longer in the show"** or **"That cue is no longer in the show"**: the button was made for a stack, group or cue that was deleted, or that belongs to another event. Nothing was sent. Make the button again from the show as it is now.
- **"That module is no longer in the show"**: the module was deleted, or the server no longer offers it. Nothing was sent.
- **"Cue number must be a whole number"**: the Go Cue Number or Set Standby field (or the variable in it) is empty or not a whole number, e.g. `1.5`. Nothing was sent.
- **"OmninoSync did not answer within 5 s"** or **"Connection lost before OmninoSync answered"**: the command was sent and may have run. Check the show before pressing again.

If a button does nothing, look at `last_result` or the connection's log in Companion: the server says why it refused.

## Troubleshooting

- **Can't connect:** check the server IP and port against Dashboard > Settings > Show Control, that Companion API is on, and that the OmninoSync server is running. If a Show Control interface is chosen there, Companion must reach the server on that interface.
- **Per-stack presets or variables missing:** they appear once the connection is up and the active event has cue stacks.
- **A button of your own shows `$NA` after a rename:** the variable ids follow the names; put the new id in the button's text (see [Variables](#variables)).
- **A button reads STACK, GROUP or MODULE NOT IN SHOW:** its stack, group or module was deleted or renamed, or another one whose name gives the same variable ids was added or deleted. A stack or group button also reads it while another event or no event is active, a module button when the server no longer offers the module. Drag the preset in again (see [NOT IN SHOW](#not-in-show)).
- **A button reads CUE NOT IN SHOW:** its cue was deleted, or another event or no event is active. Drag the cue's preset in again.
- **A button reads `--`:** there is no value to show: Companion is offline, no screen runs on battery, nothing was sent yet, or the group's level is not known yet.
- **A button shows `$NA` where a cue, a time or a level should be:** Companion has not reached the server since it started; the text fills in at the first connection. On a button for a screen group, also: the server is too old to list its groups.

## Support

- Website: https://omninosync.com
- Email: support@omnino.com
