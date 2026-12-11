// The agent's commands for bases and the tracker (stage 9), as the Notion connector reads and writes pages:
// `buba:bases` (bases and their fields), `buba:rows` (find rows), `buba:row` (one row: fields, text, comments),
// `buba:row-new`, `buba:row-set`, `buba:row-comment`, `buba:row-delete`, `buba:row-move`, and for tasks
//                                                                                                                
// flags as the service's — `buba:whoami`, `buba:changes`, `buba:acceptances`, `buba:row-text`, `buba:row-link`,
// `buba:row-pr`, `buba:row-duplicate`, `buba:comment-edit`; a writing one takes `idem=` (its key: a repeat writes
// nothing, for 28 days across restarts) and `rev=` (the row's version it read). As the connector makes databases (G25): `buba:base-new`, `buba:field-new`,
// `buba:field-set`, `buba:field-delete`; the section's pages — `buba:pages`, `buba:page`, `buba:page-new`,
// `buba:page-set`; row templates and their schedule — `buba:templates`, `buba:template-new`, `buba:template-set`,
// `buba:template-delete`.
// Values go by field name as one JSON object. The work is in ./bases-run.ts, loaded with the first of these
// commands: its store of bases then follows vault events, and a vault no agent works in pays nothing at start.
import type { Plugin } from 'obsidian';
import { CliError, withFields, type Fields } from '../core/cli/answer.ts';
import {
  INDEXING,
  parseBaseNew,
  parseFieldDelete,
  parseFieldNew,
  parseFieldSet,
  parsePage,
  parsePageNew,
  parsePages,
  parsePageSet,
  parseRow,
  parseRowMove,
  parseTemplateDelete,
  parseTemplateNew,
  parseTemplates,
  parseTemplateSet,
  ROWS_DEFAULT,
  ROWS_MAX,
} from '../core/cli/bases.ts';
import type { Params } from '../core/cli/input.ts';
import { registerBubaCli } from '../platform/cli.ts';
import type { BasesCommands } from './bases-run.ts';

const BASE_FLAG = {
  value: '<name | id | tasks>',
  description: 'base by name, id, or tasks / projects / areas for the tracker base',
};
const AS_FLAG = {
  value: '<role>',
  description:
    'your role (Manager, Builder, Reviewer…): signs the comment, «Created by», the assignee and the row’s history; Agent by default',
};
const ROW_FLAG = {
  value: '<id | number | title>',
  description: 'row by id (buba:rows), by its number (DEV-12, old letters too), or by title',
};
/*                                                              */
const IDEM_FLAG = {
  value: '<key>',
  description:
    'the operation key, 8 to 64 letters, digits, _ and -: a repeat with the same key and flags writes nothing and answers as before; this computer keeps the keys 28 days, across restarts of Obsidian',
};
const REV_FLAG = {
  value: '<time>',
  description: 'the row version (rev) you read: a field changed after it is refused with stale',
};
const VALUES_FLAG = {
  value: '<JSON object>',
  description:
    'field name to value: text, number, true/false, YYYY-MM-DD, an option, a list; a relation takes row titles or ids; null clears',
};

const FIELD_FLAG = { value: '<name>', description: 'field by name, as buba:bases names it' };
const PAGE_FLAG = {
  value: '<id | title>',
  description: 'a page of the section «Bases and pages» by id or title; top — the top of the section',
};
const TEMPLATE_FLAG = { value: '<id | name>', description: 'row template by id or name (buba:templates)' };
/** The settings of a field, in buba:field-new and buba:field-set. */
const FIELD_SETTINGS = {
  options: {
    value: '<JSON list>',
    description:
      'options of a select, multi or status: names, or {"name","color","group"}; buba:field-set adds or recolors',
  },
  related: { value: '<base name | id>', description: 'a relation: the related base' },
  one: { value: '<true | false>', description: 'a relation: one link only; bare — true' },
  twoway: {
    value: '<true | false>',
    description: 'a relation: the related base shows the links back; bare — true',
  },
  rollup: {
    value: '<JSON object>',
    description:
      'a rollup: {"relation": <relation field>, "field": <field of the related base>, "fn": count | sum | …}',
  },
  format: { value: '<plain | rub | usd | eur | percent>', description: 'a number: how it is shown' },
  default: {
    value: '<value>',
    description:
      'what a new row gets: an option (a JSON list for multi), a priority, true for a checkbox, today for a date',
  },
};
/** The schedule of a row template (D5: a repeat lives on a template, not in a field). */
const SCHEDULE_FLAGS = {
  repeat: {
    value: '<rule | off>',
    description:
      'make a row from the template on a schedule: "every day", "every 2 weeks on mon, thu", "every month on 31", "every year on 03-08"; off stops it',
  },
  from: { value: '<YYYY-MM-DD>', description: 'the first day of the schedule; today by default' },
  at: { value: '<HH:mm>', description: 'the time of day the row is made; empty — around midnight' },
  until: { value: '<YYYY-MM-DD | none>', description: 'the last day of the schedule; none — never ends' },
  default: { value: '<true | false>', description: '«New» makes rows from this template; bare — true' },
};

export function registerBasesCli(plugin: Plugin): void {
  let commands: Promise<BasesCommands> | null = null;
  const start = (): Promise<BasesCommands> =>
    (commands ??= import('./bases-run.ts')
      .then(({ BasesCommands }) => BasesCommands.start(plugin))
      .catch((error: unknown) => {
        commands = null;
        throw error;
      }));
  // While Obsidian indexes the vault, a command waits for it a while; still indexing — the answer, a refusal too,
  // says its rows may be missing (review 9, R9-3).
  const run =
    (action: (bases: BasesCommands, params: Params) => Fields | Promise<Fields>) =>
    async (params: Params): Promise<Fields> => {
      const bases = await start();
      const indexing = await bases.indexing();
      try {
        const out = await action(bases, params);
        return indexing ? { ...out, ...INDEXING } : out;
      } catch (error) {
        throw indexing && error instanceof CliError ? withFields(error, INDEXING) : error;
      }
    };

  registerBubaCli(
    plugin,
    'bases',
    'bases with their fields: names, types, options, related bases — what buba:row-set takes; agents: open to agents',
    { base: BASE_FLAG, as: AS_FLAG },
    run((bases, params) => bases.op('bases', params)),
  );

  registerBubaCli(
    plugin,
    'whoami',
    'who you are to Buba: your role, the build, the bases open to agents',
    { as: AS_FLAG },
    run((bases, params) => bases.op('whoami', params)),
  );

  const feedFlags = {
    after: { value: '<next>', description: 'the mark: next of the previous answer; 0 — from the start' },
    base: BASE_FLAG,
    limit: { value: '<1-1000>', description: 'entries in the answer, 200 by default' },
    as: AS_FLAG,
  };
  registerBubaCli(
    plugin,
    'changes',
    'what changed in the bases after the mark: fields, new rows, the page text, comments, skipped operations',
    feedFlags,
    run((bases, params) => bases.op('changes', params)),
  );

  registerBubaCli(
    plugin,
    'acceptances',
    'the tasks the owner accepted after the mark: his own move of the status into Done',
    feedFlags,
    run((bases, params) => bases.op('acceptances', params)),
  );

  registerBubaCli(
    plugin,
    'base-lock-move',
    'preview or apply conversion of explicitly selected legacy locks in this vault',
    {
      'vault-path': { value: '<absolute vault path>', description: 'exact path of the active desktop vault' },
      allow: { value: '<id,id,...>', description: 'comma-separated base ids' },
      apply: { value: '<true>', description: 'apply after Sync; omitted for dry run' },
    },
    run((bases, params) => {
      if (!params['vault-path'] || !params.allow || (params.apply !== undefined && params.apply !== 'true'))
        throw new CliError('bad-query', 'vault-path and allow are required; apply=true to make changes');
      return bases.lockMove(params['vault-path'], params.allow, params.apply === 'true');
    }),
  );

  registerBubaCli(
    plugin,
    'rows',
    'find rows of a base: by text, field values, and for tasks by status, assignee, owner attention, due date',
    {
      base: BASE_FLAG,
      text: {
        value: '<text>',
        description: 'in the title, the values or the page text; any base without base=',
      },
      where: {
        value: '<JSON object>',
        description: 'field name to wanted value; a list means any of them, null — empty',
      },
      status: {
        value: '<open | todo | progress | done | option>',
        description: 'tasks by status; bare — open',
      },
      assignee: { value: '<me | agent | option>', description: 'tasks by assignee; bare — me' },
      attention: {
        value: '<needed | answered | option>',
        description: 'tasks by owner attention; bare — needed',
      },
      due: { value: '<overdue | today | week | none | YYYY-MM-DD>', description: 'tasks by due date' },
      parent: {
        value: '<id | number | title>',
        description: 'rows under this parent row; empty — no parent',
      },
      project: { value: '<id | number | title>', description: 'rows of this project; empty — no project' },
      label: { value: '<option | tag>', description: 'rows with this option or tag in any of their fields' },
      title: { value: '<text>', description: 'rows with exactly this title, any case' },
      changedAfter: { value: '<YYYY-MM-DD | time>', description: 'rows changed after this moment' },
      statusSince: {
        value: '<YYYY-MM-DD | time>',
        description: 'rows whose status has not changed since this moment, by the history',
      },
      limit: { value: `<1-${ROWS_MAX}>`, description: `rows in the answer, ${ROWS_DEFAULT} by default` },
      cursor: { value: '<next>', description: 'the next page: next of the previous answer' },
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('rows', params)),
  );

  registerBubaCli(
    plugin,
    'row',
    'one row: its number, every field, what blocks it, the page text, the comments and its history, rev and textHash',
    { row: ROW_FLAG, base: BASE_FLAG, as: AS_FLAG },
    run((bases, params) => bases.op('row', params)),
  );

  registerBubaCli(
    plugin,
    'row-new',
    'a new row as "New" makes it — from the base default template, else with the defaults of the base — then the given values',
    {
      base: BASE_FLAG,
      title: { value: '<text>', description: 'title of the row' },
      values: VALUES_FLAG,
      text: { value: '<text>', description: 'page text below the properties' },
      template: {
        value: '<id | name | none>',
        description:
          'the row template it is made from; the base default one when absent, as "New" uses it; none — an empty row',
      },
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-new', params)),
  );

  registerBubaCli(
    plugin,
    'row-set',
    'change fields of a row; each value is checked against the field type and options before anything is written',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      title: { value: '<text>', description: 'new title' },
      values: VALUES_FLAG,
      rev: REV_FLAG,
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-set', params)),
  );

  registerBubaCli(
    plugin,
    'row-comment',
    'add a comment to a row: the comments of its page, as from the comment field',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      text: { value: '<text>', description: 'comment, up to 1000 characters' },
      kind: {
        value: '<checkpoint | verdict | handoff | note | …>',
        description: 'what the comment is; a verdict only from the role reviewer',
      },
      thread: { value: '<comment id>', description: 'answer in the thread of this comment' },
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-comment', params)),
  );

  registerBubaCli(
    plugin,
    'comment-edit',
    'change the text of your own comment of a row; a comment of anyone else is refused with not-author',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      comment: { value: '<id>', description: 'the comment, by the id buba:row gives' },
      text: { value: '<text>', description: 'its new text, up to 1000 characters' },
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('comment-edit', params)),
  );

  registerBubaCli(
    plugin,
    'row-text',
    'change the page text of a row: whole (with the textHash you read), a piece at the start, or a piece replaced',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      how: { value: '<whole | start | replace>', description: 'how the text changes' },
      text: {
        value: '<text>',
        description: 'the new text, the piece put at the start, or the piece put instead',
      },
      piece: { value: '<text>', description: 'replace: the text replaced, found in the page exactly once' },
      hash: { value: '<textHash>', description: 'whole: the textHash of the text you read (buba:row)' },
      rev: REV_FLAG,
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-text', params)),
  );

  registerBubaCli(
    plugin,
    'row-link',
    'add or take away a link of a row: blocks, blockedBy, related, parent, project',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      link: { value: '<blocks | blockedBy | related | parent | project>', description: 'the kind of link' },
      to: { value: '<id | number | title>', description: 'the row linked' },
      drop: { value: '<true | false>', description: 'take the link away; bare — true' },
      rev: REV_FLAG,
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-link', params)),
  );

  registerBubaCli(
    plugin,
    'row-pr',
    'add a pull request link to «PR» (the ones there stay) and set «Branch»',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      pr: { value: '<link>', description: 'the link of the pull request, https://' },
      branch: { value: '<name>', description: 'the branch' },
      rev: REV_FLAG,
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-pr', params)),
  );

  registerBubaCli(
    plugin,
    'row-duplicate',
    'mark a row a duplicate of another: «Duplicate of» and the status Duplicate in one change',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      of: { value: '<id | number | title>', description: 'the row this one repeats' },
      rev: REV_FLAG,
      idem: IDEM_FLAG,
      as: AS_FLAG,
    },
    run((bases, params) => bases.op('row-duplicate', params)),
  );

  registerBubaCli(
    plugin,
    'task-take',
    'take a task: assignee your role (Agent by default) and status In progress; a task in work by another role is refused with taken',
    { row: ROW_FLAG, base: BASE_FLAG, rev: REV_FLAG, idem: IDEM_FLAG, as: AS_FLAG },
    run((bases, params) => bases.op('task-take', params)),
  );

  registerBubaCli(
    plugin,
    'task-done',
    'close a task: status Done; a repeating task moves to its next due date, as its checkbox does',
    { row: ROW_FLAG, base: BASE_FLAG, idem: IDEM_FLAG, as: AS_FLAG },
    run((bases, params) => bases.taskDone(parseRow(params), params.idem)),
  );

  registerBubaCli(
    plugin,
    'row-delete',
    'delete a row with its files: to the trash the vault is set to, as the row menu deletes it',
    { row: ROW_FLAG, base: BASE_FLAG, as: AS_FLAG },
    run((bases, params) => bases.rowDelete(parseRow(params))),
  );

  registerBubaCli(
    plugin,
    'row-move',
    'move a row with its files to another base, as "Move to…": values under fields of the same name show there',
    {
      row: ROW_FLAG,
      base: BASE_FLAG,
      to: { value: '<base name | id>', description: 'the base it goes to' },
      as: AS_FLAG,
    },
    run((bases, params) => bases.rowMove(parseRowMove(params))),
  );

  registerBubaCli(
    plugin,
    'base-new',
    'a new base with its fields, at the top of the section «Bases and pages» or inside a page',
    {
      name: { value: '<text>', description: 'name of the base' },
      parent: PAGE_FLAG,
      fields: {
        value: '<JSON list>',
        description:
          'fields: {"name","type","options","base","one","twoWay","rollup","format","default"} each; type text, number, select, multi, people, date, checkbox, url, email, phone, relation, status, priority, rollup',
      },
    },
    run((bases, params) => bases.baseNew(parseBaseNew(params))),
  );

  registerBubaCli(
    plugin,
    'field-new',
    'add a field to a base, shown in its first view, as the "+" of a view makes it',
    {
      base: BASE_FLAG,
      name: { value: '<text>', description: 'name of the field' },
      type: {
        value: '<type>',
        description:
          'text (default), number, select, multi, people, date, checkbox, url, email, phone, relation, status, priority, rollup',
      },
      ...FIELD_SETTINGS,
    },
    run((bases, params) => bases.fieldNew(parseFieldNew(params))),
  );

  registerBubaCli(
    plugin,
    'field-set',
    'change a field as its menu does: name, type (values converted), options, relation, rollup, format, default',
    {
      base: BASE_FLAG,
      field: FIELD_FLAG,
      name: { value: '<text>', description: 'new name' },
      type: { value: '<type>', description: 'new type: the values are converted, as Notion converts them' },
      ...FIELD_SETTINGS,
      renameoptions: { value: '<JSON object>', description: 'options renamed: {"old name": "new name"}' },
      deleteoptions: { value: '<JSON list>', description: 'options deleted: rows lose them' },
    },
    run((bases, params) => bases.fieldSet(parseFieldSet(params))),
  );

  registerBubaCli(
    plugin,
    'field-delete',
    'delete a field and its values in every row, after a copy of them; it cannot be undone',
    { base: BASE_FLAG, field: FIELD_FLAG },
    run((bases, params) => bases.fieldDelete(parseFieldDelete(params))),
  );

  registerBubaCli(
    plugin,
    'pages',
    'the section «Bases and pages»: its pages and bases in their order, with what is inside each',
    { parent: { ...PAGE_FLAG, description: 'only what is inside this page' } },
    run((bases, params) => bases.pages(parsePages(params))),
  );

  registerBubaCli(
    plugin,
    'page',
    'one page of the section: title, icon, where it sits, its text and what is inside it',
    { page: PAGE_FLAG },
    run((bases, params) => bases.page(parsePage(params))),
  );

  registerBubaCli(
    plugin,
    'page-new',
    'a new page at the top of the section «Bases and pages» or inside a page',
    {
      title: { value: '<text>', description: 'title of the page' },
      parent: PAGE_FLAG,
      text: { value: '<text>', description: 'text of the page (Markdown)' },
      icon: { value: '<icon>', description: 'an emoji or a Lucide icon id' },
    },
    run((bases, params) => bases.pageNew(parsePageNew(params))),
  );

  registerBubaCli(
    plugin,
    'page-set',
    'change a page: title, icon, its text, or the page it sits in',
    {
      page: PAGE_FLAG,
      title: { value: '<text>', description: 'new title' },
      text: { value: '<text>', description: 'the page text, replaced' },
      append: { value: '<text>', description: 'text added at the end of the page' },
      icon: { value: '<icon | none>', description: 'an emoji or a Lucide icon id; none removes it' },
      parent: { ...PAGE_FLAG, description: 'the page it moves into, last; top — the top of the section' },
    },
    run((bases, params) => bases.pageSet(parsePageSet(params))),
  );

  registerBubaCli(
    plugin,
    'templates',
    'row templates of a base, as the "New ▾" menu lists them: values, text, schedule, the default one',
    { base: BASE_FLAG },
    run((bases, params) => bases.templates(parseTemplates(params))),
  );

  registerBubaCli(
    plugin,
    'template-new',
    'a new row template of a base: values, text, and a schedule to make rows from it',
    {
      base: BASE_FLAG,
      name: { value: '<text>', description: 'name of the template: the title of rows made from it' },
      values: VALUES_FLAG,
      text: { value: '<text>', description: 'page text of rows made from it' },
      ...SCHEDULE_FLAGS,
    },
    run((bases, params) => bases.templateNew(parseTemplateNew(params))),
  );

  registerBubaCli(
    plugin,
    'template-set',
    'change a row template: name, values, text, its schedule, whether "New" uses it',
    {
      base: BASE_FLAG,
      template: TEMPLATE_FLAG,
      name: { value: '<text>', description: 'new name' },
      values: VALUES_FLAG,
      text: { value: '<text>', description: 'page text of rows made from it, replaced' },
      ...SCHEDULE_FLAGS,
    },
    run((bases, params) => bases.templateSet(parseTemplateSet(params))),
  );

  registerBubaCli(
    plugin,
    'template-delete',
    'delete a row template, as its menu does: to the trash the vault is set to; its repeat stops, "New" forgets it',
    { base: BASE_FLAG, template: TEMPLATE_FLAG },
    run((bases, params) => bases.templateDelete(parseTemplateDelete(params))),
  );
}
