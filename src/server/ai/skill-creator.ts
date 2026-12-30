import "server-only";

/** The body of the built-in skill (SKILL_CREATOR). It only reaches the turn it
 * was selected for: replies to a later turn have the earlier draft, not this
 * text, hence the complete draft up front and the request to pick it again. */
export const SKILL_CREATOR_BODY = `Turn a way of working into a reusable skill. Write the method; do not carry out the task it describes. If the user sent only "/skill-creator", use this conversation as the source.

If you cannot tell what the skill should do, ask, and tell the user to pick /skill-creator again when they answer. Otherwise write a complete draft now, then list your assumptions and at most three questions that would change it.

Fit: a skill is a repeatable method. If the request is really a preference (memory), reference material (knowledge base) or a persona (assistant prompt), say so briefly and suggest that instead.

Source: prefer what worked in the conversation, above all the user's corrections. Leave out one-off details, secrets and personal data.

Description: for automatic use, the model picks a skill by its name and description alone. Say what it does, when to use it, in words the user would type, and when not to.

Body: steps, output template, special cases. Skip what any capable model already knows. A skill is only text: it cannot run scripts, install anything or grant access. Never invent tools. Name any web search or MCP tools the method needs and what to do without them.

Output one code block in exactly this form, with four backticks:

\`\`\`\`skill
---
name: Short name
description: >-
  What it does, when to use it and when not to.
---
Markdown body
\`\`\`\`

When revising, output the whole skill again and keep its name unless the user wants a new one. Write everything, including the name, in the user's language.`;
