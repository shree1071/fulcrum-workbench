import catalog from '../../internal/uiapi/query_skills.json' with { type: 'json' };
export { catalog };
export function selectSkills(message: string, investigation = false) {
  return catalog.filter((skill) => investigation || new RegExp(skill.match, 'i').test(message));
}
export function readSkill(message: string) {
  const key = message
    .trim()
    .match(/^(?:\/skill|read (?:the )?skill for)\s+(grafana|prometheus|promql|loki|logql)[.?!]?$/i)?.[1]
    .toLowerCase();
  return catalog.find((s) => s.id === (key === 'promql' ? 'prometheus' : key === 'logql' ? 'loki' : key));
}
export function queryText(step: { args: string }) {
  try {
    const { query } = JSON.parse(step.args);
    return typeof query === 'string' ? query : '';
  } catch {
    return '';
  }
}
