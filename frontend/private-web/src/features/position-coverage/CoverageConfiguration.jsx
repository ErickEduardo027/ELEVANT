import { useRef, useState } from 'react';
import AppLink from '../../components/AppLink';
import { useTranslation } from '../../i18n/LanguageScope';
import { createCommandKeyHolder } from '../../services/commandKeys';
import {
  addOccStandConstraint, removeOccStandConstraint, updateOccStandAttributes, updateOccTerminalRules,
} from '../../services/occCoverageService';
import { isConflict } from '../../services/problemMessages';
import { standDisplayCode } from '../../services/standCodes';
import { useOptionalDepartmentAccess } from '../access/DepartmentAccessContext';
import OccButton from '../occ-ui/OccButton';
import OccDataTable from '../occ-ui/OccDataTable';
import { OccSelectField, OccTextField, occControlClass } from '../occ-ui/OccField';
import OccGlyph from '../occ-ui/OccGlyph';
import OccPanel from '../occ-ui/OccPanel';
import OccPlate from '../occ-ui/OccPlate';
import { CHECK, CHECKBOX, CoverageConfirm, CoverageProblem, LINK, MASTER_DETAIL, problemOf } from './CoverageParts';
import { coverageMessages } from './coverageMessages';
import { useFocusFallback } from './useFocusFallback';

// «Configuración» of «Cobertura de posiciones» (2-A): the attributes of the terminal's stands, the terminal's rules and
// the combined stands. 10 de diciembre de 2026: every command says what it still needs before it is sent, shows its
// failure beside its own panel, confirms what it did, and the drafts of a panel outlive a change of another.

// The same box inside a table row, beside its short word.
const FLAG = 'inline-flex items-center gap-1.5 text-sm text-occ-text [@media(pointer:coarse)]:min-h-11';
const FLAG_BOX = 'h-4 w-4 shrink-0 accent-occ-accent';
const ROW_ERROR = 'flex items-start gap-1.5 text-xs text-occ-text';
const ATTRIBUTE_KEYS = Object.freeze(['hasBoardingBridge', 'isRemote', 'maxAircraftSize', 'isActive']);
// A refusal that says the board on screen is old: something was removed (404) or changed (409). It is read again.
const outdated = failure => failure?.status === 404 || failure?.status === 409;
// The rules carry no Idempotency-Key (11-dic): after a 5xx or no answer, only the board read again says whether the
// change was saved. A stand's attributes carry theirs, and their retry confirms it.
const unsettledRule = failure => outdated(failure) || failure?.status == null || failure.status >= 500;

// A stand's row as the board has it now: a new version, a change here or in «Datos maestros», starts the row's draft
// and its intent again from the board.
const standSignature = stand => [stand.standId, stand.version, stand.hasBoardingBridge, stand.isRemote,
  stand.maxAircraftSize, stand.isActive].join('|');

/**
 * The attributes of the terminal's stands (2-A), one editable row each. The change carries the stand's version on the
 * board, the one «Datos maestros» shows, and the intent's key of that row: a retry after no answer replays the first
 * result. A stand changed or removed meanwhile, here or in «Datos maestros», reads the board again; the row's error is
 * kept by the stand, so it survives that re-read. A saved row says so (10-dic).
 */
function StandAttributes({ stands, date, onChange, onStale, notify }) {
  const { t } = useTranslation(coverageMessages);
  const [drafts, setDrafts] = useState({});
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState({});
  const intents = useRef(new Map());
  // A saved row loses its «Guardar»: the keyboard stays in the table.
  const tableRef = useRef(null);
  useFocusFallback(Object.values(saving).some(Boolean), tableRef);
  const draftOf = stand => drafts[standSignature(stand)] ?? stand;
  const edit = (stand, change) => {
    const signature = standSignature(stand);
    setDrafts(all => ({ ...all, [signature]: { ...(all[signature] ?? stand), ...change } }));
  };
  const intentOf = stand => {
    const signature = standSignature(stand);
    if (!intents.current.has(signature)) intents.current.set(signature, createCommandKeyHolder());
    return intents.current.get(signature);
  };
  const save = async stand => {
    const draft = draftOf(stand);
    const code = standDisplayCode(stand.code);
    setErrors(all => ({ ...all, [stand.standId]: null }));
    setSaving(all => ({ ...all, [stand.standId]: true }));
    const attributes = { date, hasBoardingBridge: draft.hasBoardingBridge, isRemote: draft.isRemote,
      maxAircraftSize: draft.maxAircraftSize ?? null, isActive: draft.isActive, expectedVersion: stand.version };
    try {
      onChange(await intentOf(stand).run('stand-attributes', attributes,
        key => updateOccStandAttributes(stand.standId, attributes, key)));
      notify(t('configuration.attributes.saved', { code }));
    } catch (failure) {
      const message = failure?.status === 404 ? t('configuration.attributes.notFound', { code }) : failure?.message;
      setErrors(all => ({ ...all, [stand.standId]: message }));
      if (isConflict(failure) || failure?.status === 404) onStale();
    } finally {
      setSaving(all => ({ ...all, [stand.standId]: false }));
    }
  };
  const flag = (stand, key, label) => (
    <label className={FLAG}>
      <input type="checkbox" className={FLAG_BOX} checked={draftOf(stand)[key]}
        onChange={event => edit(stand, { [key]: event.target.checked })} />
      {label}
    </label>
  );

  const columns = [
    { key: 'stand', header: t('configuration.attributes.columns.stand'), width: '6rem', render: stand => <OccPlate kind="stand">{stand.code}</OccPlate> },
    {
      key: 'attributes', header: t('configuration.attributes.columns.attributes'), width: '18rem',
      render: stand => (
        <span className="flex flex-wrap items-center gap-x-4">
          {flag(stand, 'hasBoardingBridge', t('configuration.attributes.bridge'))}
          {flag(stand, 'isRemote', t('configuration.attributes.remote'))}
          {flag(stand, 'isActive', t('configuration.attributes.active'))}
        </span>
      ),
    },
    {
      key: 'size', header: t('configuration.attributes.columns.size'), width: '11rem',
      render: stand => (
        <select aria-label={t('configuration.attributes.size', { code: standDisplayCode(stand.code) })}
          className={`${occControlClass({ kind: 'select' })} w-40`} value={draftOf(stand).maxAircraftSize ?? ''}
          onChange={event => edit(stand, { maxAircraftSize: event.target.value || null })}>
          <option value="">{t('configuration.attributes.anySize')}</option>
          {Object.entries(t('sizes')).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      ),
    },
    {
      key: 'change', header: '',
      render: stand => {
        const draft = draftOf(stand);
        const error = errors[stand.standId];
        return (
          <span className="flex flex-col items-start gap-1">
            {ATTRIBUTE_KEYS.some(key => draft[key] !== stand[key]) && (
              <OccButton size="sm" busy={saving[stand.standId] === true} busyLabel={t('configuration.rules.saving')}
                onClick={() => void save(stand)}>
                {t('configuration.attributes.save')}
              </OccButton>
            )}
            {error && (
              <span role="alert" className={ROW_ERROR}>
                <OccGlyph name="attention" className="mt-px" />
                <span className="min-w-0">{error}</span>
              </span>
            )}
          </span>
        );
      },
    },
  ];
  return (
    <div ref={tableRef} tabIndex={-1} role="group" aria-label={t('configuration.attributes.title')}>
      <OccDataTable caption={t('configuration.attributes.title')} columns={columns} rows={stands} getRowId={stand => stand.standId} />
    </div>
  );
}

/**
 * «Reglas de la terminal» (10-dic): the maximum of stands per agent is checked in its field (a whole number from 1 to
 * 6, never empty), «Guardar reglas» says what it still needs, its failure shows in this panel and a save says what was
 * saved. The board's rules can change under the drafts (this save, another seat): a field the person did not touch
 * takes the new value, an edited one keeps its draft.
 */
function TerminalRules({ terminal, date, onChange, onStale, notify }) {
  const { t } = useTranslation(coverageMessages);
  const [max, setMax] = useState(String(terminal.maxStandsPerAgent));
  const [bridge, setBridge] = useState(terminal.requiresBridgeQualification);
  const [base, setBase] = useState({ max: terminal.maxStandsPerAgent, bridge: terminal.requiresBridgeQualification });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  // «Guardar reglas» has nothing to save after a save: the keyboard goes on from the panel's field.
  const maxRef = useRef(null);
  useFocusFallback(busy, maxRef);
  // Adjusted while rendering: no effect and no render in between.
  if (base.max !== terminal.maxStandsPerAgent || base.bridge !== terminal.requiresBridgeQualification) {
    if (max === String(base.max)) setMax(String(terminal.maxStandsPerAgent));
    if (bridge === base.bridge) setBridge(terminal.requiresBridgeQualification);
    setBase({ max: terminal.maxStandsPerAgent, bridge: terminal.requiresBridgeQualification });
  }
  const value = max.trim() === '' ? Number.NaN : Number(max);
  const valid = Number.isInteger(value) && value >= 1 && value <= 6;
  const unchanged = valid && value === terminal.maxStandsPerAgent && bridge === terminal.requiresBridgeQualification;

  const save = async () => {
    if (!valid || unchanged) return;
    setBusy(true);
    setProblem(null);
    try {
      onChange(await updateOccTerminalRules(terminal.terminalId,
        { date, maxStandsPerAgent: value, requiresBridgeQualification: bridge }));
      notify(t(bridge ? 'configuration.rules.savedWithBridge' : 'configuration.rules.saved', { code: terminal.code, max: value }));
    } catch (failure) {
      setProblem(problemOf(failure, failure?.status === 404
        ? t('configuration.rules.notFound', { code: terminal.code }) : failure?.message));
      if (unsettledRule(failure)) onStale();
    } finally { setBusy(false); }
  };
  return (
    <OccPanel title={t('configuration.rules.title')} meta={t('terminal', { code: terminal.code })}>
      <div className="flex flex-col gap-3 p-3">
        <div className="flex flex-wrap items-start gap-3">
          <OccTextField type="number" label={t('configuration.rules.max')} className="w-56" min={1} max={6} step={1} required
            ref={maxRef} value={max} error={valid ? undefined : t('configuration.rules.maxInvalid')}
            onChange={event => setMax(event.target.value)} />
          <label className={`${CHECK} self-end`}>
            <input type="checkbox" className={CHECKBOX} checked={bridge} onChange={event => setBridge(event.target.checked)} />
            {t('configuration.rules.bridge')}
          </label>
          <div className="flex flex-col items-start gap-1 self-end">
            <OccButton busy={busy} busyLabel={t('configuration.rules.saving')} disabled={!valid || unchanged}
              disabledReason={[!valid && t('configuration.rules.fixMax'), unchanged && t('configuration.rules.noChanges')]}
              onClick={() => void save()}>
              {t('configuration.rules.save')}
            </OccButton>
          </div>
        </div>
        {problem ? <CoverageProblem {...problem} /> : null}
      </div>
    </OccPanel>
  );
}

/**
 * «Posiciones combinadas» (2-A). 10-dic: «Añadir regla» says what it still needs, a rule that already exists is
 * stopped before it is sent, and «Quitar» asks first; each says what it did, and its failure shows in this panel (or in
 * the dialog that asked).
 */
function CombinedStands({ board, date, onChange, onStale, notify }) {
  const { t } = useTranslation(coverageMessages);
  const [rule, setRule] = useState({ standId: '', kind: 'Cancels', affectedStandId: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  // The rule «Quitar» asks about: `{ item, busy, problem }`.
  const [removing, setRemoving] = useState(null);
  // What stays in the panel after a rule is added or removed, for the keyboard to go on from.
  const hintRef = useRef(null);
  useFocusFallback(busy, hintRef);
  const kinds = t('kinds');
  const codeOf = standId => standDisplayCode(board.stands.find(stand => stand.standId === standId)?.code ?? '');
  const ruleText = ({ stand, affected, kind }) => t('configuration.combined.rule', { stand, affected,
    effect: t(`configuration.combined.effects.${kind}`) });
  const textOf = item => ruleText({ stand: standDisplayCode(item.standCode), affected: standDisplayCode(item.affectedStandCode),
    kind: item.kind });
  const existing = board.constraints.find(item => item.standId === rule.standId
    && item.affectedStandId === rule.affectedStandId && item.kind === rule.kind) ?? null;
  const missing = [!rule.standId && t('configuration.combined.missing.stand'),
    !rule.affectedStandId && t('configuration.combined.missing.affected'),
    rule.standId && rule.standId === rule.affectedStandId && t('configuration.combined.missing.same'),
    existing && t('configuration.combined.missing.exists', { rule: textOf(existing) })];
  const blocked = missing.some(Boolean);

  const add = async () => {
    if (blocked) return;
    const text = ruleText({ stand: codeOf(rule.standId), affected: codeOf(rule.affectedStandId), kind: rule.kind });
    setBusy(true);
    setProblem(null);
    try {
      onChange(await addOccStandConstraint({ date, ...rule }));
      setRule(value => ({ ...value, standId: '', affectedStandId: '' }));
      notify(t('configuration.combined.added', { rule: text }));
    } catch (failure) {
      // A rule that exists is a conflict without a code of its own: never «los datos cambiaron» alone.
      let message = failure?.message;
      if (failure?.status === 409) message = t('configuration.combined.conflict');
      else if (failure?.status === 404) message = t('configuration.combined.notFound');
      setProblem(problemOf(failure, message));
      if (unsettledRule(failure)) onStale();
    } finally { setBusy(false); }
  };
  const remove = async () => {
    const { item } = removing;
    setRemoving(value => ({ ...value, busy: true, problem: null }));
    try {
      onChange(await removeOccStandConstraint(item.id, date));
      setRemoving(null);
      notify(t('configuration.combined.removeDialog.done', { rule: textOf(item) }));
    } catch (failure) {
      const message = failure?.status === 404 ? t('configuration.combined.removeDialog.notFound') : failure?.message;
      setRemoving(value => value && { ...value, busy: false, problem: problemOf(failure, message) });
      if (unsettledRule(failure)) onStale();
    }
  };
  const closeRemoval = () => setRemoving(value => (value?.busy ? value : null));

  return (
    <>
      <OccPanel title={t('configuration.combined.title')}>
        <div className="flex flex-col gap-3 p-3">
          <p ref={hintRef} tabIndex={-1} className="text-xs text-occ-muted">{t('configuration.combined.hint')}</p>
          {board.constraints.length > 0 && (
            <ul className="divide-y divide-occ-line">
              {board.constraints.map(item => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <OccPlate kind="stand">{item.standCode}</OccPlate>
                    <span>{kinds[item.kind]}</span>
                    <OccPlate kind="stand">{item.affectedStandCode}</OccPlate>
                  </span>
                  <OccButton size="sm" onClick={() => setRemoving({ item, busy: false, problem: null })}>
                    {t('configuration.combined.remove')}
                  </OccButton>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            {[['standId', t('configuration.combined.when')], ['affectedStandId', t('configuration.combined.then')]].map(([key, label]) => (
              <OccSelectField key={key} label={label} className="w-28" value={rule[key]}
                onChange={event => setRule(value => ({ ...value, [key]: event.target.value }))}>
                <option value="">{t('configuration.combined.none')}</option>
                {board.stands.map(stand => <option key={stand.standId} value={stand.standId}>{standDisplayCode(stand.code)}</option>)}
              </OccSelectField>
            ))}
            <OccSelectField label={t('configuration.combined.effect')} className="w-44" value={rule.kind}
              onChange={event => setRule(value => ({ ...value, kind: event.target.value }))}>
              <option value="Cancels">{t('configuration.combined.effects.Cancels')}</option>
              <option value="NarrowbodyOnly">{t('configuration.combined.effects.NarrowbodyOnly')}</option>
            </OccSelectField>
          </div>
          <div className="flex flex-col items-start gap-1">
            <OccButton busy={busy} busyLabel={t('configuration.combined.adding')} disabled={blocked} disabledReason={missing}
              onClick={() => void add()}>
              {t('configuration.combined.add')}
            </OccButton>
          </div>
          {problem ? <CoverageProblem {...problem} /> : null}
        </div>
      </OccPanel>
      <CoverageConfirm open={removing !== null} busy={removing?.busy === true} problem={removing?.problem}
        title={t('configuration.combined.removeDialog.title')}
        body={removing ? t('configuration.combined.removeDialog.body', { rule: textOf(removing.item),
          stand: standDisplayCode(removing.item.standCode), affected: standDisplayCode(removing.item.affectedStandCode) }) : ''}
        confirmLabel={t('configuration.combined.removeDialog.confirm')} busyLabel={t('configuration.combined.removeDialog.busy')}
        onConfirm={() => void remove()} onClose={closeRemoval} fallbackRef={hintRef} />
    </>
  );
}

/**
 * OCC loads the real PUJ layout here: stand attributes, terminal limits and combined stands. Keyed by the terminal
 * only (10-dic): saving the rules no longer starts the other panels' drafts again. `notify(message)` confirms a command.
 */
export default function CoverageConfiguration({ board, terminal, date, onChange, onStale, notify }) {
  const { t } = useTranslation(coverageMessages);
  const access = useOptionalDepartmentAccess();
  const stands = board.stands.filter(stand => stand.terminalId === terminal.terminalId);
  const [linkBefore, linkAfter] = t('configuration.attributes.masterData').split('{link}');
  return (
    <div className={MASTER_DETAIL}>
      <OccPanel title={t('configuration.attributes.title')}>
        <div className="space-y-1 px-3 pt-3 text-xs text-occ-muted">
          <p>{t('configuration.attributes.hint')}</p>
          {access?.can('operations.master_data.read') && (
            <p>{linkBefore}<AppLink href="/admin-occ/master-data" className={LINK}>{t('configuration.attributes.masterDataLink')}</AppLink>{linkAfter}</p>
          )}
        </div>
        {/* A new version on the board (a change here or in «Datos maestros») starts the row again from it. */}
        <StandAttributes stands={stands} date={date} onChange={onChange} onStale={onStale} notify={notify} />
      </OccPanel>
      <div className="flex min-w-0 flex-col gap-3">
        <TerminalRules terminal={terminal} date={date} onChange={onChange} onStale={onStale} notify={notify} />
        <CombinedStands board={board} date={date} onChange={onChange} onStale={onStale} notify={notify} />
      </div>
    </div>
  );
}
