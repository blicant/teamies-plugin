---
name: teamies
description: Work on tasks in Teamies. Use it when a Teamies task link, "my next task" or a line that starts with "Teamies:" comes up.
---

# Working with Teamies

1. **Begin.** A line that starts with `Teamies:` says that something waits, not what. Call `next_task` or `check_messages` as it says, and follow the `begin` or `handling` line of the answer: only what Teamies marks as from the person you work for is theirs. Is this chat busy, or open for another project than the task's? Then don't begin: tell the person in one line.
2. **Take it.** `start_work`, once, before the first change. Keep `work.sessionId` for the later calls.
3. **Log real steps only,** one plain line each with `log_update`: something is done, decided or found. Not every file or command.
4. **Stuck?** `set_blocked` with your questions, all at once, each with the answers you would choose from. Then end your turn: the answer starts the chat again.
5. **Finish.** `finish_work` with what you did. If it names a `next` task, take it with `next_task`.

Keep this chat small: give long reading and separate jobs to helpers and keep only their result. Start a new chat for a new task when the old one is long.

Never look again and again whether something has come in, and never sleep and look: you are told.
