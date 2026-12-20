# Quickstart: Auto-fetch

1. Start the app with `ARBARETO_PROFILE_ROOT` set to a scratch folder (README "Development").
2. Create a disposable repository with a local bare remote. Open it.
3. Open Settings > Background fetch. Check that the checkbox is off. Turn it on, and set 5 minutes.
4. Add a commit to the bare remote. Wait 5 minutes. The status line shows "Background fetch at {time}: 1 reference changed.", and the history shows the new remote commit.
5. Minimize the window for 6 minutes. No fetch runs. Restore the window. The fetch runs.
6. Set `credential.helper` to a test helper outside the list. The next line names the helper, and no fetch process starts.
7. Point the remote at a slow local remote. While "Fetching origin in the background…" shows, select Commit. The commit starts within 5 seconds, and the line states "Background fetch stopped for Commit."
