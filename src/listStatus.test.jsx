import fs from "node:fs";
import path from "node:path";
import React from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { isListStatus, listStatusClass } from "./listStatus";
import { BannerTile } from "./components/BannerWall";

const banner = { id: "b1", title: "Test", width: 6, numberOfMissions: 6, lengthMeters: 1200, picture: "/bnrs/pictures/test" };

const tile = (listType) =>
  render(
    <MemoryRouter>
      <BannerTile banner={banner} listType={listType} />
    </MemoryRouter>
  ).container;

describe("list status (To do / Done / Hidden) on banner cards", () => {
  it("maps Bannergress list types to a card class", () => {
    expect(listStatusClass("todo")).toBe(" ls-todo");
    expect(listStatusClass("done")).toBe(" ls-done");
    expect(listStatusClass("blacklist")).toBe(" ls-blacklist");
    expect(listStatusClass(null)).toBe("");
    expect(listStatusClass("none")).toBe("");
    expect(isListStatus("todo")).toBe(true);
    expect(isListStatus(undefined)).toBe(false);
  });

  it("tints wall tiles and shows a filled status badge", () => {
    for (const type of ["todo", "done", "blacklist"]) {
      const el = tile(type);
      expect(el.querySelector(".art").classList.contains(`ls-${type}`)).toBe(true);
      expect(el.querySelector(`.art-ls.${type} svg`)).not.toBeNull();
    }
  });

  it("leaves plain tiles alone", () => {
    const el = tile(null);
    expect(el.querySelector(".art").className).not.toMatch(/ls-/);
    expect(el.querySelector(".art-ls")).toBeNull();
  });

  it("defines the tint and stripe colours for every status", () => {
    const css = fs.readFileSync(path.join(__dirname, "m3.css"), "utf8");
    for (const [type, strong] of [["todo", "#e4aa3a"], ["done", "#69b77b"], ["blacklist", "#d47777"]]) {
      expect(css).toContain(`--ls-${type}-strong: ${strong};`);
      expect(css).toMatch(new RegExp(`\\.ls-${type} \\{[^}]*--ls-strong: var\\(--ls-${type}-strong\\)`));
    }
    expect(css).toMatch(/\.mv-rc-item\[class\*="ls-"\] \.mv-rc/);
    expect(css).toMatch(/\.mdp-source\[class\*="ls-"\]/);
  });
});
