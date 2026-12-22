import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedAgents, contextSource, readableAgents, withTargetAccess } from "@/launchSettings/targetAccess";

const LOCAL = "localhost:1534";
const LAB = "lab-host:1535";

test("allowedAgents: reads the stored list", () => {
    assert.deepEqual(allowedAgents([LOCAL, LAB]), [LOCAL, LAB]);
});

test("allowedAgents: nothing stored allows nothing", () => {
    assert.deepEqual(allowedAgents(undefined), []);
});

test("allowedAgents: drops values that are not addresses and duplicates", () => {
    assert.deepEqual(allowedAgents([LOCAL, 1534, null, LOCAL]), [LOCAL]);
    assert.deepEqual(allowedAgents({ [LOCAL]: true }), []);
});

test("withTargetAccess: allows an address", () => {
    assert.deepEqual(withTargetAccess([LOCAL], LAB, true), [LOCAL, LAB]);
});

test("withTargetAccess: an allowed address is not added again", () => {
    assert.deepEqual(withTargetAccess([LOCAL, LAB], LOCAL, true), [LOCAL, LAB]);
});

test("withTargetAccess: removes only the address turned off", () => {
    assert.deepEqual(withTargetAccess([LOCAL, LAB], LOCAL, false), [LAB]);
    assert.deepEqual(withTargetAccess([LAB], LOCAL, false), [LAB]);
});

test("contextSource: a running session comes first, also when Target Access is on", () => {
    assert.equal(contextSource(LOCAL, [LOCAL], [LOCAL]), "session");
    assert.equal(contextSource(LOCAL, [LOCAL], []), "session");
});

test("contextSource: without a session, the editor's connection if Target Access is on", () => {
    assert.equal(contextSource(LOCAL, [LAB], [LOCAL]), "connection");
});

test("contextSource: nothing without a session and without Target Access", () => {
    assert.equal(contextSource(LOCAL, [LAB], [LAB]), undefined);
    assert.equal(contextSource(LOCAL, [], []), undefined);
});

test("readableAgents: the agents with a session or Target Access, once each", () => {
    assert.deepEqual(readableAgents([LOCAL], [LOCAL, LAB]), [LOCAL, LAB]);
    assert.deepEqual(readableAgents([], []), []);
});
