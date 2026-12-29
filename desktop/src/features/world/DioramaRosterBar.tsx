import { Link } from 'react-router';
import { PixelIcon } from '../../ui';
import { DIORAMA_SCENES, HERO_ARCHETYPES, type DioramaSceneId, type HeroArchetype } from './dioramaConfig';
import { statusLabelForAgent, toneForAgentStatus, type DioramaSelection, type LiveAgentSeat } from './dioramaTypes';
import styles from './worldDiorama.module.css';

export interface DioramaRosterBarProps {
  title: string;
  scene: DioramaSceneId;
  focusProject: string | null;
  agents: readonly LiveAgentSeat[];
  selection: DioramaSelection | null;
  urgentCount: number;
  workingCount: number;
  inReviewCount: number;
  urgentJumpHref: string | null;
  urgentJumpLabel: string | null;
  onSelectScene: (scene: DioramaSceneId) => void;
  onSelectAgent: (sessionId: string) => void;
  onSelectArchetype: (archetypeId: HeroArchetype['id']) => void;
  onOpenTableView?: () => void;
  onExitProject?: () => void;
}

const MAX_OVERFLOW_ROSTER_CARDS = 2;

export function DioramaRosterBar({
  title,
  scene,
  focusProject,
  agents,
  selection,
  urgentCount,
  workingCount,
  inReviewCount,
  urgentJumpHref,
  urgentJumpLabel,
  onSelectScene,
  onSelectAgent,
  onSelectArchetype,
  onOpenTableView,
  onExitProject,
}: DioramaRosterBarProps) {
  // Pair each of the 4 guild archetypes with the highest-priority live session matching it,
  // and render any remaining live sessions right beside them so no live agent is ever hidden.
  const assignedSessionIds = new Set<string>();
  const archetypeSlots = HERO_ARCHETYPES.map((hero) => {
    const matching = agents.filter((agent) => agent.archetype.id === hero.id);
    const primary = matching[0] ?? null;
    if (primary) assignedSessionIds.add(primary.id);
    const totalOps = matching.reduce((sum, item) => sum + item.operationCount, 0);
    return {
      hero,
      primary,
      sessionCount: matching.length,
      totalOps,
    };
  });

  const overflowAgents = agents.filter((agent) => !assignedSessionIds.has(agent.id));
  const visibleOverflowAgents = overflowAgents.slice(0, MAX_OVERFLOW_ROSTER_CARDS);
  const hiddenOverflowCount = Math.max(0, overflowAgents.length - visibleOverflowAgents.length);

  return (
    <header className={styles.rosterBar} aria-label="World command bar and hero roster">
      <div className={styles.rosterBrand}>
        <div className={styles.rosterTitleRow}>
          <h1 className={styles.rosterTitle} title={title}>
            {title}
          </h1>
          {focusProject && onExitProject ? (
            <button
              type="button"
              className={styles.exitProjectChip}
              onClick={onExitProject}
              title="Return to Engineering Village"
            >
              ← Village
            </button>
          ) : null}
        </div>
        <div className={styles.sceneSwitcher} role="tablist" aria-label="World diorama scenes">
          {DIORAMA_SCENES.map((item) => {
            const active = scene === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-scene={item.id}
                data-active={active || undefined}
                className={styles.scenePill}
                onClick={() => onSelectScene(item.id)}
                title={`${item.label} (Shortcut ${item.shortcut})`}
              >
                <span className={styles.sceneShortcut} aria-hidden="true">
                  {item.shortcut}
                </span>
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.heroRoster} role="group" aria-label="Guild hero and live agent roster">
        {archetypeSlots.map(({ hero, primary, sessionCount, totalOps }) => {
          const isSelected = primary
            ? selection?.kind === 'agent' && selection.sessionId === primary.id
            : selection?.kind === 'archetype' && selection.archetypeId === hero.id;
          const tone = primary ? toneForAgentStatus(primary.status, primary.attention.state) : 'idle';
          const statusLabel = primary ? statusLabelForAgent(primary.status, primary.attention.state) : 'Standby';
          const countDisplay = primary ? (totalOps > 0 ? totalOps : sessionCount) : 0;

          return (
            <button
              key={hero.id}
              type="button"
              className={styles.heroCard}
              data-selected={isSelected || undefined}
              data-tone={tone}
              data-active-session={primary ? 'true' : undefined}
              style={{ '--hero-accent': hero.accent } as React.CSSProperties}
              onClick={() => (primary ? onSelectAgent(primary.id) : onSelectArchetype(hero.id))}
              aria-pressed={isSelected}
              aria-label={
                primary
                  ? `${hero.name}: ${primary.title} (${statusLabel}, ${countDisplay} active)`
                  : `${hero.name} (${hero.roleTitle}, standby)`
              }
            >
              <span className={styles.heroPortraitFrame}>
                <img
                  src={hero.portrait}
                  alt=""
                  className={styles.heroPortraitImg}
                  width={44}
                  height={44}
                  decoding="async"
                />
                <span className={styles.heroStatusDot} data-tone={tone} aria-hidden="true" />
                <span className={styles.heroCritterBadge} title={hero.critterLabel} aria-hidden="true">
                  {hero.critterImage ? (
                    <img
                      src={hero.critterImage}
                      alt=""
                      width={14}
                      height={14}
                      className={styles.heroCritterImg}
                      decoding="async"
                    />
                  ) : (
                    <PixelIcon name="lantern" size={12} />
                  )}
                </span>
                <span
                  className={styles.heroCountBadge}
                  title={primary ? `${sessionCount} session(s), ${totalOps} operation(s)` : 'No active sessions'}
                >
                  {countDisplay}
                </span>
              </span>
              <span className={styles.heroCardCopy}>
                <span className={styles.heroCardName}>{primary ? primary.title : hero.name}</span>
                <span className={styles.heroCardMeta} data-tone={tone}>
                  {primary ? `${hero.name} · ${statusLabel}` : hero.roleTitle}
                </span>
              </span>
            </button>
          );
        })}

        {visibleOverflowAgents.map((agent) => {
          const isSelected = selection?.kind === 'agent' && selection.sessionId === agent.id;
          const tone = toneForAgentStatus(agent.status, agent.attention.state);
          const statusLabel = statusLabelForAgent(agent.status, agent.attention.state);
          return (
            <button
              key={agent.id}
              type="button"
              className={styles.heroCard}
              data-selected={isSelected || undefined}
              data-tone={tone}
              data-active-session="true"
              style={{ '--hero-accent': agent.archetype.accent } as React.CSSProperties}
              onClick={() => onSelectAgent(agent.id)}
              aria-pressed={isSelected}
              aria-label={`${agent.title} (${statusLabel})`}
            >
              <span className={styles.heroPortraitFrame}>
                <img
                  src={agent.archetype.portrait}
                  alt=""
                  className={styles.heroPortraitImg}
                  width={44}
                  height={44}
                  decoding="async"
                />
                <span className={styles.heroStatusDot} data-tone={tone} aria-hidden="true" />
                <span className={styles.heroCountBadge}>{agent.operationCount || 1}</span>
              </span>
              <span className={styles.heroCardCopy}>
                <span className={styles.heroCardName}>{agent.title}</span>
                <span className={styles.heroCardMeta} data-tone={tone}>
                  {agent.thread.provider} · {statusLabel}
                </span>
              </span>
            </button>
          );
        })}

        {hiddenOverflowCount > 0 ? (
          <button
            type="button"
            className={styles.rosterOverflowPill}
            onClick={onOpenTableView}
            title={`View ${hiddenOverflowCount} more live sessions in table view`}
            aria-label={`View ${hiddenOverflowCount} more live sessions in table view`}
          >
            +{hiddenOverflowCount}
          </button>
        ) : null}
      </div>

      <div className={styles.rosterStatusArea} role="group" aria-label="Fleet telemetry">
        {urgentCount > 0 && urgentJumpHref ? (
          <Link className={styles.urgentJumpPill} to={urgentJumpHref} title="Jump to urgent session in Focus">
            <span className={styles.urgentPulseDot} aria-hidden="true" />
            <span>
              Needs you ({urgentCount}){urgentJumpLabel ? ` · ${urgentJumpLabel}` : ''}
            </span>
          </Link>
        ) : null}
        {workingCount > 0 ? (
          <span className={styles.telemetryPill} data-tone="working">
            <strong className={styles.tabular}>{workingCount}</strong> working
          </span>
        ) : null}
        {inReviewCount > 0 ? (
          <span className={styles.telemetryPill} data-tone="review">
            <strong className={styles.tabular}>{inReviewCount}</strong> in review
          </span>
        ) : null}
      </div>
    </header>
  );
}
