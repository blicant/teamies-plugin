**Several sub-agents at once.** What the person or the project's setup says about it comes first, such as "one at a time" or "three at once". (`start_work` shows that setup to the sub-agent: let it tell you.) Otherwise they may work at the same time when their tasks don't depend on each other and don't change the same files. Tasks that change the same files or folder go one after the other, unless each has a copy of its own. If you can't tell, one after the other. They share this chat in Teamies, so:

- `next_task` gives this chat the same task until it is finished. Give each sub-agent its task by number or link instead, and let none of them call `next_task`, also when `finish_work` names a next one. "Work through my list" goes one after the other for now.
- Each uses the `work.sessionId` of its own task in every later call.
- They share the messages too. Each passes as `seen` only those about its own task. The others then come again, for whoever they are for.
- One big task may be split among several. Then only one of them, or you, calls `start_work`, `log_update` and `finish_work` for it.
