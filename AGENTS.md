<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Test private lead helpers by extracting their TypeScript declarations in isolated tests; this keeps production exports and UI dependencies unchanged.
- Keep lead test detection in a browser-safe module synchronized on route changes; use only tab/session state, clear it on fresh normal traffic or a new unmarked entry, and never derive it from long-lived attribution.
