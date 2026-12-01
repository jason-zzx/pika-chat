import { describe, expect, it } from "vitest";

import {
  transformCitationMarkers,
  type MdastNode,
} from "./citations";

describe("transformCitationMarkers", () => {
  it("splits text around [n] markers into sup-tagged nodes", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [{ type: "text", value: "see [1] and [2] here" }],
        },
      ],
    };

    transformCitationMarkers(tree);

    expect(tree.children?.[0]?.children).toEqual([
      { type: "text", value: "see " },
      { type: "text", value: "[1]", data: { hName: "sup" } },
      { type: "text", value: " and " },
      { type: "text", value: "[2]", data: { hName: "sup" } },
      { type: "text", value: " here" },
    ]);
  });

  it("keeps a multi-source group [n, m] as one sup marker", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [{ type: "text", value: "both [3, 5] agree" }],
        },
      ],
    };

    transformCitationMarkers(tree);

    expect(tree.children?.[0]?.children).toEqual([
      { type: "text", value: "both " },
      { type: "text", value: "[3, 5]", data: { hName: "sup" } },
      { type: "text", value: " agree" },
    ]);
  });

  it("accepts tight, ideographic-comma, and fullwidth-comma groups", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [{ type: "text", value: "[1,2] [3、4] [5，6]" }],
        },
      ],
    };

    transformCitationMarkers(tree);

    expect(tree.children?.[0]?.children).toEqual([
      { type: "text", value: "[1,2]", data: { hName: "sup" } },
      { type: "text", value: " " },
      { type: "text", value: "[3、4]", data: { hName: "sup" } },
      { type: "text", value: " " },
      { type: "text", value: "[5，6]", data: { hName: "sup" } },
    ]);
  });

  it("handles adjacent markers and bracketless text", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: "[1][2]" },
            { type: "text", value: "no markers" },
          ],
        },
      ],
    };

    transformCitationMarkers(tree);

    expect(tree.children?.[0]?.children).toEqual([
      { type: "text", value: "[1]", data: { hName: "sup" } },
      { type: "text", value: "[2]", data: { hName: "sup" } },
      { type: "text", value: "no markers" },
    ]);
  });

  it("never rewrites code, inline code, or raw HTML values", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        { type: "code", value: "arr[1] = 2" },
        {
          type: "paragraph",
          children: [{ type: "inlineCode", value: "a[1]" }],
        },
        { type: "html", value: "<sup>[3]</sup>" },
      ],
    };

    transformCitationMarkers(tree);

    expect(tree.children).toEqual([
      { type: "code", value: "arr[1] = 2" },
      {
        type: "paragraph",
        children: [{ type: "inlineCode", value: "a[1]" }],
      },
      { type: "html", value: "<sup>[3]</sup>" },
    ]);
  });

  it("skips link and image subtrees so no chip nests inside an anchor", () => {
    const tree: MdastNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            {
              type: "link",
              children: [{ type: "text", value: "docs [1]" }],
            },
            {
              type: "linkReference",
              children: [{ type: "text", value: "ref [2]" }],
            },
            { type: "text", value: "plain [3]" },
          ],
        },
      ],
    };

    transformCitationMarkers(tree);

    expect(tree.children?.[0]?.children).toEqual([
      { type: "link", children: [{ type: "text", value: "docs [1]" }] },
      {
        type: "linkReference",
        children: [{ type: "text", value: "ref [2]" }],
      },
      { type: "text", value: "plain " },
      { type: "text", value: "[3]", data: { hName: "sup" } },
    ]);
  });
});
