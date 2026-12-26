#!/usr/bin/env bash
cd "$(dirname "$0")/editor-src" || exit 1
# Finder-launched shells may lack Homebrew's PATH (node, npm).
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if npm ci --ignore-scripts && npm test && npm run build; then
  echo; echo "Done: js/rubric-text-editor.js. Reload rubric_editor.html to use it."
  status=0
else
  echo; echo "Build FAILED (see the messages above)."
  status=1
fi
exit $status
