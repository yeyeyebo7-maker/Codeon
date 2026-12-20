<!-- Built-in report skill. Diagnostics are added in packages/core/src/plugin/skill.ts. -->

# Report a Codeon Issue

Use this skill when the user wants to report a Codeon bug or problem.

## Workflow

1. Check that the problem is a Codeon bug and not expected behavior.
2. Search for an existing issue in the Codeon GitHub repository. If one matches, give the user its URL and offer to add details there.
3. Collect the standard runtime diagnostics from the end of this skill. Do not include API keys, tokens, or private file contents.
4. Write a clear title, steps to reproduce, expected result, actual result, and Codeon version.
5. Ask the user before publishing anything. Use GitHub CLI only if the user agrees and is signed in.

## Runtime Diagnostics

The runtime diagnostics snapshot is generated when the skill is loaded. Include it in the report, after removing any sensitive local paths or secrets.
