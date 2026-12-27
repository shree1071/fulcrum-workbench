// SPDX-License-Identifier: Apache-2.0
package uiapi

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"strings"
)

//go:embed query_skills.json
var skillData []byte

type querySkill struct {
	ID, Name, Title, Match string
	Rules                  []string
	pattern                *regexp.Regexp
}

var querySkills = func() []querySkill {
	var skills []querySkill
	if err := json.Unmarshal(skillData, &skills); err != nil {
		panic(err)
	}
	for i := range skills {
		skills[i].pattern = regexp.MustCompile("(?i)" + skills[i].Match)
	}
	return skills
}()

func (res *ChatAgentResult) skillContext(investigation bool) string {
	question := res.Question
	if strings.HasPrefix(question, "Prior conversation for context (JSON):") {
		if _, current, ok := strings.Cut(question, "\nCurrent question: "); ok {
			question = current
		}
	}
	var b strings.Builder
	for _, skill := range querySkills {
		if !investigation && !skill.pattern.MatchString(question) {
			continue
		}
		if b.Len() == 0 {
			b.WriteString("\nUse these query skills only with available tools. If unavailable, label proposed queries as unexecuted examples. Never treat guidance as evidence.\n")
		}
		res.Skills = append(res.Skills, skill.ID)
		b.WriteString(skill.Name + " — " + skill.Title + ". " + strings.Join(skill.Rules, " ") + "\n")
	}
	return b.String()
}
