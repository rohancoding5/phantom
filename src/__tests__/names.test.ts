import { test } from "node:test";
import assert from "node:assert/strict";
import { closestPopular, editDistance, gluedFrom, isPopular, isPopularElsewhere, scopeLookalike } from "../names.js";

test("editDistance counts a swapped pair of letters as one edit", () => {
  assert.equal(editDistance("reqeusts", "requests"), 1);
  assert.equal(editDistance("express", "expresss"), 1);
  assert.equal(editDistance("same", "same"), 0);
});

test("closestPopular finds the package a typo was aiming for", () => {
  assert.equal(closestPopular("expresss", "npm"), "express");
  assert.equal(closestPopular("reqeusts", "pypi"), "requests");
  assert.equal(closestPopular("lodashget", "npm"), "lodash.get");
});

test("closestPopular leaves popular packages and short names alone", () => {
  assert.equal(closestPopular("express", "npm"), null);
  assert.equal(closestPopular("zox", "npm"), null);
});

test("python names are compared the way pip compares them", () => {
  assert.equal(isPopular("Typing_Extensions", "pypi"), true);
  assert.equal(isPopular("typing.extensions", "pypi"), true);
});

test("scopeLookalike spots a popular package under a near miss of its scope", () => {
  assert.equal(scopeLookalike("@anthropic/sdk"), "@anthropic-ai/sdk");
  assert.equal(scopeLookalike("@anthropic-ai/sdk"), null);
  assert.equal(scopeLookalike("left-pad"), null);
});

test("gluedFrom recognises a popular name stuck onto a piece of another", () => {
  assert.deepEqual(gluedFrom("react-codeshift", "npm"), ["react", "jscodeshift"]);
  assert.equal(gluedFrom("react-dom", "npm"), null);
});

test("isPopularElsewhere notices a name from the other ecosystem", () => {
  assert.equal(isPopularElsewhere("numpy", "npm"), "pypi");
  assert.equal(isPopularElsewhere("express", "pypi"), "npm");
});
