import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { LOOP_RECIPES, defaultScenarioForSource } from './starters'

describe('built-in scenarios', () => {
  for (const recipe of LOOP_RECIPES) {
    it('loads the ' + recipe.id + ' scenario', () => {
      const scenario = parse(recipe.scenarioYaml)
      expect(scenario.messages.length).toBeGreaterThan(0)
      expect(scenario.expect || scenario.expect_ops || scenario.expect_contains).toBeTruthy()
    })
  }
  it('distinguishes the CLI echo from an unasserted sample', () => {
    const echo = defaultScenarioForSource('session.send("echo: " + (msg.text || ""))')
    expect(parse(echo.yaml).expect).toEqual(['echo: hello'])
    const custom = defaultScenarioForSource('import { run } from "sandclave:loops/v2"; run(handle)')
    expect(parse(custom.yaml).expect).toBeUndefined()
  })
  it('keeps the starter after introducing a custom handler', () => {
    const prelude = 'import { assistant as make, agent as task, run } from "sandclave:loops/v2";\n'
    const source = prelude + `const ask = make(); const work = task();
function loop() {
  run(msg => {
    if (msg.text === "/task") return work(msg);
    return ask(msg);
  });
}`
    expect(defaultScenarioForSource(source).id).toBe('history')
    expect(defaultScenarioForSource(source.replace('return ask(msg)', 'return work(msg)')).id).toBe('task')
    expect(defaultScenarioForSource('function loop() { my.agent(); }').id).toBe('sample')
  })
})
