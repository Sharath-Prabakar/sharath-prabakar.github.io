import React, { useState, useEffect } from 'react';
import { fplService } from '../../../services/fplService';

const AiAdvisor = ({ managerData, currentGw, selectedAnalysis, bootstrapData, liveData, layoutMode = 'all', gameweekHistory, chipsUsed }) => {
  if (!selectedAnalysis) {
    return (
      <div className="fpl-card">
        <h2 style={{ color: '#d4af37', margin: '0 0 15px 0' }}>No AI Reports Found</h2>
        <p style={{ color: '#888' }}>
          Run the weekly FPL Manager script to generate an AI report for this gameweek.
        </p>
      </div>
    );
  }

  const latestAnalysis = selectedAnalysis;
  const squad = latestAnalysis?.squad || [];

  const isGwStarted = () => {
    if (!bootstrapData || !bootstrapData.events || !latestAnalysis) return true;
    const event = bootstrapData.events.find(e => e.id === latestAnalysis.gameweek);
    if (!event) return true;
    return new Date(event.deadline_time) < new Date();
  };

  const isStarted = isGwStarted();

  const resolvePlayerPos = (p) => {
    if (p.pos >= 1 && p.pos <= 4) return p.pos;
    const el = bootstrapData?.elements?.find(e => e.id === p.id || e.web_name === p.name);
    return el?.element_type || null;
  };

  const getLegalBest11 = (list) => {
    if (list.length <= 11) return list;
    const gks = list.filter(p => resolvePlayerPos(p) === 1).sort((a, b) => (b.expected || 0) - (a.expected || 0));
    const defs = list.filter(p => resolvePlayerPos(p) === 2).sort((a, b) => (b.expected || 0) - (a.expected || 0));
    const mids = list.filter(p => resolvePlayerPos(p) === 3).sort((a, b) => (b.expected || 0) - (a.expected || 0));
    const fwds = list.filter(p => resolvePlayerPos(p) === 4).sort((a, b) => (b.expected || 0) - (a.expected || 0));
    const formations = [[3,4,3],[3,5,2],[4,4,2],[4,3,3],[4,5,1],[5,2,3],[5,3,2],[5,4,1]];
    let best = null;
    let bestSum = -1;
    for (const [d, m, f] of formations) {
      if (gks.length < 1 || defs.length < d || mids.length < m || fwds.length < f) continue;
      const xi = [gks[0], ...defs.slice(0, d), ...mids.slice(0, m), ...fwds.slice(0, f)];
      const sum = xi.reduce((acc, pl) => acc + (pl.expected || 0), 0);
      if (sum > bestSum) { bestSum = sum; best = xi; }
    }
    return best || [...list].sort((a, b) => (b.expected || 0) - (a.expected || 0)).slice(0, 11);
  };

  const top11 = getLegalBest11(squad);
  const xiExpected = top11.reduce((sum, p) => sum + (p.expected || 0) * (p.is_captain ? 2 : 1), 0).toFixed(1);
  const totalExpected = squad.reduce((sum, p) => sum + (p.expected || 0), 0).toFixed(1);

  const getPlayerActualPoints = (p) => {
    if (!isStarted) return 0;
    if (liveData && liveData.elements) {
      const elId = p.id || bootstrapData?.elements?.find(e => e.web_name === p.name)?.id;
      if (elId) {
        const liveEl = liveData.elements.find(e => e.id === elId);
        if (liveEl && liveEl.stats) {
          return Number(liveEl.stats.total_points);
        }
      }
    }
    const el = bootstrapData?.elements?.find(e => e.id === p.id || e.web_name === p.name);
    const raw = p.actual ?? p.actual_points ?? el?.event_points ?? 0;
    return Number(raw);
  };

  const actualStarters = squad.filter(p => p.positionOrder && p.positionOrder <= 11);
  const actual11 = actualStarters.length === 11 ? actualStarters : top11;
  const xiActual = actual11.reduce((sum, p) => sum + getPlayerActualPoints(p) * (p.is_captain ? 2 : 1), 0);
  const totalActual = squad.reduce((sum, p) => sum + getPlayerActualPoints(p), 0);

  const getTeamCode = (teamIdOrName) => {
    if (!bootstrapData?.teams) return null;
    const team = bootstrapData.teams.find(t => t.id === teamIdOrName || t.name === teamIdOrName);
    return team?.code;
  };

  const getTeamShortName = (teamIdOrName) => {
    if (!bootstrapData?.teams) return null;
    const team = bootstrapData.teams.find(t => t.id === teamIdOrName || t.name === teamIdOrName);
    return team?.short_name;
  };

  const renderCaptaincyDetails = (text) => {
    if (!text) return null;
    const isHaaland = text.toLowerCase().includes('haaland');
    const isSalah = text.toLowerCase().includes('salah');
    const isPalmer = text.toLowerCase().includes('palmer');
    const isSaka = text.toLowerCase().includes('saka');
    
    let highlightColor = '#d4af37';
    if (isHaaland) highlightColor = '#6CABDD'; // City Blue
    else if (isSalah) highlightColor = '#C8102E'; // Liverpool Red
    else if (isPalmer) highlightColor = '#034694'; // Chelsea Blue
    else if (isSaka) highlightColor = '#EF0107'; // Arsenal Red

    const parts = text.split('\n');
    return (
      <div style={{ padding: '12px', background: 'rgba(212, 175, 55, 0.05)', borderRadius: '8px', border: `1px solid rgba(212, 175, 55, 0.2)` }}>
        {parts.map((p, i) => {
          const isMainCaptain = p.toLowerCase().includes('captain:') && !p.toLowerCase().includes('vice');
          return (
            <div key={i} style={{ 
              marginBottom: i < parts.length - 1 ? '6px' : '0',
              fontWeight: isMainCaptain ? 'bold' : 'normal',
              color: isMainCaptain ? highlightColor : '#ccc',
              fontSize: isMainCaptain ? '1.1rem' : '0.9rem'
            }}>
              {p.replace(/^(Captain:|Vice-Captain:)/i, (match) => match)}
            </div>
          );
        })}
      </div>
    );
  };



  const renderDashboard = () => (
    <>
    <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
      <div className="fpl-card" style={{ padding: '20px', flex: '1.8', minWidth: '320px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
          <h2 style={{ color: '#d4af37', margin: 0, fontSize: '1.2rem' }}>AI Projections (GW {latestAnalysis.gameweek})</h2>
          <span style={{ color: '#888', fontSize: '0.8rem' }}>Analyzed: {new Date(latestAnalysis.analyzedAt).toLocaleString()}</span>
        </div>
        
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'nowrap', overflowX: 'auto', paddingBottom: '4px' }}>
          <div style={{ background: '#111', padding: '12px 8px', borderRadius: '8px', flex: 1, minWidth: '60px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.72rem' }}>XI Projected</div>
            <div style={{ color: '#4caf50', fontSize: '1.4rem', fontWeight: 'bold' }}>{xiExpected}</div>
          </div>
          <div style={{ background: '#111', padding: '12px 8px', borderRadius: '8px', flex: 1, minWidth: '60px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.72rem' }}>XI Actual</div>
            <div style={{ color: (isStarted && xiActual > 0) ? '#00ff87' : '#e0e0e0', fontSize: '1.4rem', fontWeight: 'bold' }}>{isStarted ? xiActual : '-'}</div>
          </div>
          <div style={{ background: '#111', padding: '12px 8px', borderRadius: '8px', flex: 1, minWidth: '60px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.72rem' }}>Squad Total</div>
            <div style={{ color: '#d4af37', fontSize: '1.4rem', fontWeight: 'bold' }}>{totalExpected}</div>
          </div>
          <div style={{ background: '#111', padding: '12px 8px', borderRadius: '8px', flex: 1, minWidth: '60px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.72rem' }}>Squad Actual</div>
            <div style={{ color: (isStarted && totalActual > 0) ? '#00ff87' : '#e0e0e0', fontSize: '1.4rem', fontWeight: 'bold' }}>{isStarted ? totalActual : '-'}</div>
          </div>
          <div style={{ background: '#111', padding: '12px 8px', borderRadius: '8px', flex: 1, minWidth: '60px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.72rem' }}>Bank</div>
            <div style={{ color: '#e0e0e0', fontSize: '1.4rem', fontWeight: 'bold' }}>£{latestAnalysis.bank}m</div>
          </div>
        </div>

        <div style={{ marginTop: '18px', paddingTop: '16px', borderTop: '1px solid #333' }}>
          <div style={{ minWidth: '220px' }}>
            <h3 style={{ color: '#d4af37', margin: '0 0 8px 0', fontSize: '0.85rem', textTransform: 'uppercase' }}>Squad Health</h3>
            {(() => {
              const allInjuries = [];
              const seenInjuries = new Set();

              const addInjury = (inj) => {
                if (!inj || typeof inj !== 'string') return;
                if (inj.toLowerCase().includes('not our player')) return;
                const playerName = inj.split(' (')[0].split(':')[0].trim();
                if (!seenInjuries.has(playerName)) {
                  seenInjuries.add(playerName);
                  allInjuries.push(inj);
                }
              };

              if (latestAnalysis.injuries) {
                latestAnalysis.injuries.forEach(addInjury);
              }

              if (gameweekHistory && gameweekHistory.length > 0) {
                gameweekHistory.forEach(item => {
                  if (item.injuries) {
                    item.injuries.forEach(addInjury);
                  }
                });
              }

              if (allInjuries.length === 0) {
                return (
                  <p style={{ color: '#4caf50', margin: 0, fontSize: '0.85rem' }}>
                    Fully fit squad! No injuries or suspensions reported.
                  </p>
                );
              }

              return (
                <ul style={{ color: '#e0e0e0', paddingLeft: '18px', margin: 0, fontSize: '0.85rem' }}>
                  {allInjuries.map((inj, i) => {
                    const playerName = inj.split(' (')[0].split(':')[0].trim();
                    const isTransferredOut = latestAnalysis.squad && !latestAnalysis.squad.some(p => p.name.includes(playerName) || playerName.includes(p.name));

                    return (
                      <li key={i} style={{ marginBottom: '6px', color: isTransferredOut ? '#888' : '#e0e0e0' }}>
                        <span style={{ textDecoration: isTransferredOut ? 'line-through' : 'none' }}>
                          {inj}
                        </span>
                        {isTransferredOut && (
                          <span style={{ 
                            color: '#00ff87', 
                            fontSize: '0.7rem', 
                            padding: '1px 6px', 
                            background: 'rgba(0, 255, 135, 0.1)', 
                            borderRadius: '3px', 
                            marginLeft: '8px',
                            fontWeight: 'bold',
                            display: 'inline-block'
                          }}>
                            Transferred Out
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              );
            })()}
          </div>
        </div>
      </div>

      <div className="fpl-card" style={{ padding: '20px', flex: '1', minWidth: '260px' }}>
        {latestAnalysis.captainRecommendation && (() => {
          let isCaptainVerified = false;
          if (latestAnalysis.squad) {
            const actualCaptain = latestAnalysis.squad.find(p => p.is_captain);
            if (actualCaptain) {
              // check if the suggested string contains the actual captain's name
              // removing any special characters just to be safe
              const cleanActual = actualCaptain.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
              const cleanSuggested = latestAnalysis.captainRecommendation.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(' (')[0].split(' V:')[0].trim();
              isCaptainVerified = cleanSuggested.includes(cleanActual) || cleanActual.includes(cleanSuggested);
            }
          }
          return (
            <div style={{ marginBottom: '25px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <h3 style={{ color: '#d4af37', margin: 0, fontSize: '0.9rem', textTransform: 'uppercase' }}>Suggested Captaincy</h3>
                {isCaptainVerified && (
                  <span style={{ 
                    color: '#00ff87', 
                    fontSize: '0.75rem', 
                    padding: '2px 6px', 
                    background: 'rgba(0, 255, 135, 0.1)', 
                    borderRadius: '4px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontWeight: 'bold'
                  }}>
                    ✓ Captain Verified
                  </span>
                )}
              </div>
              {renderCaptaincyDetails(latestAnalysis.captainRecommendation)}
            </div>
          );
        })()}

        {(() => {
          const checkCompleted = (transfer) => {
            if (transfer.includes('IN: ')) {
              const parts = transfer.split('IN: ');
              if (parts.length > 1) {
                const namePart = parts[1].split(' (')[0].trim();
                if (latestAnalysis.squad && latestAnalysis.squad.some(p => p.name.includes(namePart) || namePart.includes(p.name))) {
                  return true;
                }
              }
            }
            return false;
          };

          const allTransfers = [];
          if (latestAnalysis.transferRecommendation && !latestAnalysis.transferRecommendation.startsWith('HOLD')) {
            allTransfers.push(...latestAnalysis.transferRecommendation.split(' | ').map(t => t.trim()).filter(Boolean));
          }

          if (gameweekHistory && gameweekHistory.length > 0) {
            gameweekHistory.forEach(item => {
              if (item.transferRecommendation && !item.transferRecommendation.startsWith('HOLD')) {
                item.transferRecommendation.split(' | ').forEach(t => {
                  const clean = t.trim();
                  if (clean && checkCompleted(clean) && !allTransfers.some(existing => existing.trim() === clean)) {
                    allTransfers.push(clean);
                  }
                });
              }
            });
          }

          const isSquadVerified = allTransfers.length > 0 && allTransfers.some(t => checkCompleted(t));
          const mta = latestAnalysis.chipForecast?.multiTransferAnalysis;

          return (
            <div style={{ marginBottom: '25px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
                <h3 style={{ color: '#d4af37', margin: 0, fontSize: '0.9rem', textTransform: 'uppercase' }}>Suggested Transfers</h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {mta && mta.transferCount > 0 && (
                    <span style={{
                      color: mta.hitCost > 0 ? '#fbbf24' : '#38bdf8',
                      fontSize: '0.72rem',
                      padding: '2px 7px',
                      background: mta.hitCost > 0 ? 'rgba(251, 191, 36, 0.12)' : 'rgba(56, 189, 248, 0.12)',
                      border: `1px solid ${mta.hitCost > 0 ? 'rgba(251, 191, 36, 0.3)' : 'rgba(56, 189, 248, 0.3)'}`,
                      borderRadius: '4px',
                      fontWeight: 'bold'
                    }}>
                      {mta.transferCount} Transfer{mta.transferCount > 1 ? 's' : ''} ({mta.hitCost > 0 ? `-${mta.hitCost}pt Hit` : '0 Hit'})
                    </span>
                  )}
                  {isSquadVerified && (
                    <span style={{ 
                      color: '#00ff87', 
                      fontSize: '0.75rem', 
                      padding: '2px 6px', 
                      background: 'rgba(0, 255, 135, 0.1)', 
                      borderRadius: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontWeight: 'bold'
                    }}>
                      ✓ Squad Verified
                    </span>
                  )}
                </div>
              </div>
              <div style={{ color: '#e0e0e0', fontSize: '0.95rem', margin: 0, lineHeight: '1.6' }}>
                {allTransfers.length === 0 ? (
                  "HOLD"
                ) : (
                  allTransfers.map((transfer, index, arr) => {
                    const isCompleted = checkCompleted(transfer);
                    return (
                      <div key={index} style={{ 
                        marginBottom: index < arr.length - 1 ? '10px' : '0', 
                        paddingBottom: index < arr.length - 1 ? '10px' : '0', 
                        borderBottom: index < arr.length - 1 ? '1px solid #333' : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        flexWrap: 'wrap'
                      }}>
                        <span style={{ color: isCompleted ? '#888' : '#e0e0e0', textDecoration: isCompleted ? 'line-through' : 'none' }}>
                          {transfer}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
              {mta && mta.transferCount > 0 && (
                <div style={{
                  marginTop: '10px',
                  padding: '8px 10px',
                  background: '#111',
                  border: '1px solid #222',
                  borderRadius: '6px',
                  fontSize: '0.76rem',
                  color: '#aaa',
                  lineHeight: '1.45'
                }}>
                  <strong style={{ color: '#d4af37' }}>Tradeoff EV:</strong>{' '}
                  GW{latestAnalysis.gameweek} XI: <span style={{ color: mta.gw1XiGain >= 0 ? '#00ff87' : '#ff7070' }}>{mta.gw1XiGain >= 0 ? '+' : ''}{mta.gw1XiGain} xP</span>
                  {mta.hitCost > 0 ? ` (${mta.netGw1XiGain >= 0 ? '+' : ''}${mta.netGw1XiGain} net)` : ''}
                  {' | '}5-GW Realized: <span style={{ color: mta.realized5GwXpGain >= 0 ? '#00ff87' : '#ff7070' }}>{mta.realized5GwXpGain >= 0 ? '+' : ''}{mta.realized5GwXpGain} xP</span>
                  {mta.hitCost > 0 ? ` (${mta.netRealized5GwXpGain >= 0 ? '+' : ''}${mta.netRealized5GwXpGain} net after -${mta.hitCost}pt hit)` : ''}
                  {' | '}5-GW Net EV: <span style={{ color: mta.netSquadEvGain >= 0 ? '#38bdf8' : '#ff7070' }}>{mta.netSquadEvGain >= 0 ? '+' : ''}{mta.netSquadEvGain}</span>
                  {' | '}Post-ITB: <span style={{ color: '#e0e0e0' }}>£{Number(mta.postTransferBank).toFixed(1)}m</span>
                </div>
              )}
            </div>
          );
        })()}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
            <h3 style={{ color: '#d4af37', margin: 0, fontSize: '0.9rem', textTransform: 'uppercase' }}>Power Chip Strategy</h3>
            {(() => {
              if (latestAnalysis.chipRecommendation && latestAnalysis.chipRecommendation !== 'NONE' && chipsUsed) {
                const chipMap = {
                  'TRIPLE_CAPTAIN': '3xc',
                  'BENCH_BOOST': 'bboost',
                  'FREE_HIT': 'freehit',
                  'WILDCARD': 'wildcard'
                };
                const expectedChip = chipMap[latestAnalysis.chipRecommendation];
                const isChipVerified = chipsUsed.some(c => c.name === expectedChip && c.event === currentGw);
                
                if (isChipVerified) {
                  return (
                    <span style={{ 
                      color: '#00ff87', 
                      fontSize: '0.75rem', 
                      padding: '2px 6px', 
                      background: 'rgba(0, 255, 135, 0.1)', 
                      borderRadius: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontWeight: 'bold'
                    }}>
                      ✓ Chip Verified
                    </span>
                  );
                }
              }
              return null;
            })()}
          </div>
          <div style={{ color: '#e0e0e0', fontSize: '0.95rem', margin: 0, lineHeight: '1.6' }}>
            {latestAnalysis.chipRecommendation && latestAnalysis.chipRecommendation !== 'NONE' ? (
              <div>
                <div style={{ color: '#00ff87', fontWeight: 'bold', marginBottom: '5px' }}>
                  {latestAnalysis.chipRecommendation} RECOMMENDED
                </div>
                <div style={{ fontSize: '0.85rem', color: '#aaa' }}>{latestAnalysis.chipReason}</div>
              </div>
            ) : (
              <div>
                <div style={{ color: '#888' }}>No chip recommended for this Gameweek.</div>
                {latestAnalysis.chipReason && (
                  <div style={{ fontSize: '0.82rem', color: '#999', marginTop: '6px', lineHeight: '1.45' }}>
                    {latestAnalysis.chipReason}
                  </div>
                )}
              </div>
            )}
          </div>
      </div>
    </div>
    
    {latestAnalysis.explanation && (
      <div className="fpl-card" style={{ padding: '20px', marginTop: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <h3 style={{ color: '#d4af37', margin: 0, fontSize: '0.95rem', textTransform: 'uppercase' }}>Current Strategy</h3>
          <span style={{ color: '#888', fontSize: '0.8rem' }}>
            {latestAnalysis.analyzedAt ? new Date(latestAnalysis.analyzedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''}
          </span>
        </div>
        <p style={{ color: '#ddd', fontSize: '1rem', margin: '0 0 20px 0', lineHeight: '1.6' }}>{latestAnalysis.explanation}</p>
        
        {latestAnalysis.chipForecast && (
          <div style={{ marginTop: '20px', borderTop: '1px solid #333', paddingTop: '20px' }}>
            <h3 style={{ color: '#d4af37', margin: '0 0 15px 0', fontSize: '0.85rem', textTransform: 'uppercase' }}>Chip Forecast (Season Outlook)</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '15px' }}>
              
              {/* Half 1 (GW1-19) */}
              <div style={{ background: '#111', padding: '12px', borderRadius: '8px', border: '1px solid #222' }}>
                <h4 style={{ color: '#888', margin: '0 0 10px 0', fontSize: '0.75rem', textTransform: 'uppercase' }}>Half 1 (GW1-19)</h4>
                {latestAnalysis.chipForecast.half1 && Object.entries(latestAnalysis.chipForecast.half1).map(([chipKey, data]) => {
                  const fplNameMap = { benchBoost: 'bboost', tripleCaptain: '3xc', freeHit: 'freehit', wildcard: 'wildcard' };
                  const fplName = fplNameMap[chipKey] || chipKey;
                  const isAvailable = latestAnalysis.chipForecast.chipsAvailable?.[fplName]?.[0] !== false;
                  const usedChip = !isAvailable ? (latestAnalysis.chipForecast.chipsUsed || []).find(c => c.name === fplName && c.event <= 19) : null;
                  
                  return (
                    <div key={chipKey} style={{ marginBottom: '8px', fontSize: '0.85rem', opacity: isAvailable ? 1 : 0.4 }}>
                      <span style={{ 
                        color: isAvailable ? '#d4af37' : '#888', 
                        fontWeight: 'bold', 
                        textTransform: 'capitalize',
                        textDecoration: isAvailable ? 'none' : 'line-through'
                      }}>
                        {chipKey.replace(/([A-Z])/g, ' $1').trim()}:
                      </span>{' '}
                      {isAvailable ? (
                        <>
                          <span style={{ color: '#00ff87' }}>GW{data.bestGw}</span>
                          <div style={{ color: '#aaa', fontSize: '0.75rem', marginTop: '2px' }}>{data.reason}</div>
                        </>
                      ) : (
                        <span style={{ color: '#ff4444', fontStyle: 'italic' }}>
                          USED {usedChip ? `GW${usedChip.event}` : ''}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Half 2 (GW20-38) */}
              <div style={{ background: '#111', padding: '12px', borderRadius: '8px', border: '1px solid #222' }}>
                <h4 style={{ color: '#888', margin: '0 0 10px 0', fontSize: '0.75rem', textTransform: 'uppercase' }}>Half 2 (GW20-38)</h4>
                {latestAnalysis.chipForecast.half2 && Object.entries(latestAnalysis.chipForecast.half2).map(([chipKey, data]) => {
                  const fplNameMap = { benchBoost: 'bboost', tripleCaptain: '3xc', freeHit: 'freehit', wildcard: 'wildcard' };
                  const fplName = fplNameMap[chipKey] || chipKey;
                  const isAvailable = latestAnalysis.chipForecast.chipsAvailable?.[fplName]?.[1] !== false;
                  const usedChip = !isAvailable ? (latestAnalysis.chipForecast.chipsUsed || []).find(c => c.name === fplName && c.event > 19) : null;

                  return (
                    <div key={chipKey} style={{ marginBottom: '8px', fontSize: '0.85rem', opacity: isAvailable ? 1 : 0.4 }}>
                      <span style={{ 
                        color: isAvailable ? '#d4af37' : '#888', 
                        fontWeight: 'bold', 
                        textTransform: 'capitalize',
                        textDecoration: isAvailable ? 'none' : 'line-through'
                      }}>
                        {chipKey.replace(/([A-Z])/g, ' $1').trim()}:
                      </span>{' '}
                      {isAvailable ? (
                        <>
                          <span style={{ color: '#00ff87' }}>GW{data.bestGw}</span>
                          <div style={{ color: '#aaa', fontSize: '0.75rem', marginTop: '2px' }}>{data.reason}</div>
                        </>
                      ) : (
                        <span style={{ color: '#ff4444', fontStyle: 'italic' }}>
                          USED {usedChip ? `GW${usedChip.event}` : ''}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

            </div>
          </div>
        )}

        {(() => {
          if (!gameweekHistory || gameweekHistory.length <= 1) return null;

          const getCleanKey = (item) => {
            const trans = (item.transferRecommendation || 'HOLD').trim();
            const cleanTrans = trans.toUpperCase().startsWith('HOLD') ? 'HOLD' : trans;
            const cap = (item.captainRecommendation || '').trim();
            return cleanTrans + ' | ' + cap;
          };

          const latestTime = new Date(latestAnalysis.analyzedAt).getTime();
          // Filter out intermediate script runs within 3 minutes of the latest record
          const candidateHistory = gameweekHistory.slice(1).filter(item => {
            const itemTime = new Date(item.analyzedAt).getTime();
            return Math.abs(latestTime - itemTime) > 3 * 60 * 1000;
          });

          const seenDecisions = new Set();
          seenDecisions.add(getCleanKey(latestAnalysis));

          const previousUpdates = candidateHistory.filter(item => {
            const key = getCleanKey(item);
            if (seenDecisions.has(key)) {
              return false;
            }
            seenDecisions.add(key);
            return true;
          });

          if (previousUpdates.length === 0) return null;

          return (
            <div style={{ marginTop: '30px', borderTop: '1px solid #333', paddingTop: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
                <h3 style={{ color: '#d4af37', margin: 0, fontSize: '0.9rem', textTransform: 'uppercase' }}>
                  ⏳ Strategy Timeline (Previous Decisions)
                </h3>
                <span style={{ color: '#888', fontSize: '0.75rem' }}>
                  {previousUpdates.length} previous decision{previousUpdates.length > 1 ? 's' : ''} recorded
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                {previousUpdates.map((historyItem, index) => {
                  const date = historyItem.analyzedAt ? new Date(historyItem.analyzedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : 'Unknown Date';
                  return (
                    <div key={index} style={{ 
                      padding: '14px 16px', 
                      background: 'rgba(255, 255, 255, 0.02)', 
                      borderLeft: '3px solid #d4af37', 
                      borderRadius: '0 8px 8px 0',
                      borderTop: '1px solid #222',
                      borderRight: '1px solid #222',
                      borderBottom: '1px solid #222'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                        <span style={{ fontSize: '0.75rem', color: '#888', fontWeight: 'bold' }}>
                          📅 {date}
                        </span>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {historyItem.transferRecommendation && (
                            <span style={{ 
                              fontSize: '0.75rem', 
                              background: '#1a1a1a', 
                              border: '1px solid #333',
                              color: historyItem.transferRecommendation.includes('OUT') ? '#ff7070' : '#00ff87', 
                              padding: '2px 8px', 
                              borderRadius: '4px',
                              fontWeight: 'bold'
                            }}>
                              {historyItem.transferRecommendation}
                            </span>
                          )}
                          {historyItem.captainRecommendation && (
                            <span style={{ 
                              fontSize: '0.75rem', 
                              background: '#1a1a1a', 
                              border: '1px solid #333',
                              color: '#d4af37', 
                              padding: '2px 8px', 
                              borderRadius: '4px' 
                            }}>
                              👑 {historyItem.captainRecommendation}
                            </span>
                          )}
                          {historyItem.chipRecommendation && historyItem.chipRecommendation !== 'NONE' && (
                            <span style={{ 
                              fontSize: '0.75rem', 
                              background: '#1a1a1a', 
                              border: '1px solid rgba(0, 255, 135, 0.3)',
                              color: '#00ff87', 
                              padding: '2px 8px', 
                              borderRadius: '4px' 
                            }}>
                              ⚡ {historyItem.chipRecommendation}
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ color: '#aaa', fontSize: '0.85rem', lineHeight: '1.5' }}>
                        {historyItem.explanation}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

      </div>
    )}
    </>
  );

  const formatReasoning = (text) => {
    if (!text) return '';
    return text
      .replace(/\.?\s*xGI\/90:\s*[\d.]+(\s+from\s+[A-Za-z]+\s+is\s+elite)?\.?/gi, '.')
      .replace(/\.?\s*xGI:\s*[\d.]+\.?/gi, '.')
      .replace(/\s*\.\s*\./g, '.')
      .replace(/^\.\s*/, '')
      .replace(/\s*\.\s*$/, '.')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  const renderInsights = () => (
    <div className="fpl-card" style={{ padding: '10px', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 10px 8px 10px', borderBottom: '1px solid #333', marginBottom: '8px' }}>
        <span style={{ color: '#888', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 'bold' }}>Player</span>
        <div style={{ display: 'flex', gap: '12px', textAlign: 'right' }}>
          <span style={{ color: '#888', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 'bold', minWidth: '45px', textAlign: 'right' }}>Exp</span>
          {isStarted && <span style={{ color: '#888', fontSize: '0.75rem', textTransform: 'uppercase', fontWeight: 'bold', minWidth: '45px', textAlign: 'right' }}>Actual</span>}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', overflowY: 'auto', flex: 1, paddingRight: '5px' }}>
        {latestAnalysis.squad && [...latestAnalysis.squad].sort((a, b) => b.expected - a.expected).map(player => {
          const teamCode = getTeamCode(player.team);
          const teamShort = getTeamShortName(player.team);
          
          let opp = player.fixture;
          let fdr = null;
          if (player.fixture) {
            const match = player.fixture.match(/(.*)\s\((\d)\)$/);
            if (match) {
              opp = match[1];
              fdr = parseInt(match[2], 10);
            }
          }

          const rawActual = getPlayerActualPoints(player);
          const actualPts = rawActual * (player.is_captain ? 2 : 1);
          
          return (
            <div key={player.id} style={{ background: '#111', padding: '6px 10px', borderRadius: '4px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {teamCode && (
                    <img 
                      src={`https://resources.premierleague.com/premierleague25/badges-alt/${teamCode}.svg`} 
                      alt={player.team}
                      style={{ width: '16px', height: '16px', objectFit: 'contain', flexShrink: 0 }}
                    />
                  )}
                  <span style={{ fontWeight: 'bold', color: '#e0e0e0', fontSize: '0.85rem' }}>
                    {player.name}
                  </span>
                  <span style={{ color: '#888', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                    ({teamShort || player.team})
                    {fdr ? (
                      <span style={{ 
                        display: 'inline-block', 
                        padding: '2px 6px', 
                        borderRadius: '3px', 
                        fontSize: '0.7rem',
                        fontWeight: 'bold',
                        backgroundColor: fdr <= 2 ? '#01fc7a' : fdr === 3 ? '#ebebe4' : fdr === 4 ? '#ff005a' : '#800000',
                        color: fdr <= 3 ? '#000' : '#fff'
                      }}>
                        {opp}
                      </span>
                    ) : (
                      <span style={{ color: '#ccc' }}>{opp}</span>
                    )}
                  </span>
                  {player.is_captain && <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '0.75rem', marginLeft: '4px' }}>👑(C)</span>}
                  {player.is_vice && <span style={{ color: '#ccc', fontWeight: 'bold', fontSize: '0.75rem', marginLeft: '4px' }}>🥈(V)</span>}
                </div>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexShrink: 0, textAlign: 'right' }}>
                  <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '0.9rem', minWidth: '45px', textAlign: 'right' }}>
                    {player.expected}
                  </span>
                  {isStarted && (
                    <span style={{ 
                      color: actualPts > 0 ? '#00ff87' : '#aaa', 
                      fontWeight: 'bold', 
                      fontSize: '0.9rem', 
                      minWidth: '45px', 
                      textAlign: 'right' 
                    }}>
                      {actualPts}
                    </span>
                  )}
                </div>
              </div>
              {player.reasoning && (
                <div style={{ marginTop: '2px', fontSize: '0.75rem', color: '#777', fontStyle: 'italic', lineHeight: '1.2' }}>
                  {formatReasoning(player.reasoning)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderEndOfGwAnalysis = () => {
    if (!latestAnalysis.endOfGwAnalysis) return null;
    
    // Parse if stored as string
    let data = latestAnalysis.endOfGwAnalysis;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) {
        // Fallback: render older gameweeks (GW1-GW4) using the original markdown parser
        const formatText = (text) => {
          return text.split('\n').map((line, i) => {
            if (!line.trim()) return <br key={i} />;
            
            // Handle basic bold **text**
            const parts = line.split(/(\*\*.*?\*\*)/g);
            const formattedLine = parts.map((part, j) => {
              if (part.startsWith('**') && part.endsWith('**')) {
                return <strong key={j} style={{ color: '#fff' }}>{part.slice(2, -2)}</strong>;
              }
              return part;
            });

            // Handle headers
            if (line.trim().startsWith('### ')) {
              return <h4 key={i} style={{ color: '#38bdf8', marginTop: '15px', marginBottom: '8px' }}>{line.replace('### ', '')}</h4>;
            } else if (line.trim().startsWith('## ')) {
              return <h3 key={i} style={{ color: '#d4af37', marginTop: '20px', marginBottom: '10px' }}>{line.replace('## ', '')}</h3>;
            } else if (line.trim().startsWith('# ')) {
              return <h2 key={i} style={{ color: '#fff', marginTop: '20px', marginBottom: '10px' }}>{line.replace('# ', '')}</h2>;
            }

            // Add bullet point styling if it starts with a dash
            if (line.trim().startsWith('- ')) {
              return <div key={i} style={{ marginBottom: '8px', paddingLeft: '15px', position: 'relative' }}>
                <span style={{ position: 'absolute', left: 0 }}>•</span>
                {formattedLine.slice(1)} 
              </div>;
            }

            return <div key={i} style={{ marginBottom: '10px' }}>{formattedLine}</div>;
          });
        };

        return (
          <div className="fpl-card" style={{ padding: '24px', marginTop: '20px', border: '1px solid #2a1f00', background: '#0c0a05' }}>
            <h3 style={{ color: '#d4af37', margin: '0 0 15px 0', fontSize: '1.2rem', textTransform: 'uppercase' }}>End of Gameweek Analysis</h3>
            <div style={{ color: '#e0e0e0', fontSize: '0.95rem', lineHeight: '1.6' }}>
              {formatText(data)}
            </div>
          </div>
        );
      }
    }

    const deltaColor = data.delta >= 0 ? '#00ff87' : '#ff4444';
    const vsAvg = data.actualPoints - data.averagePoints;
    const vsAvgColor = vsAvg >= 0 ? '#00ff87' : '#ff4444';

    return (
      <div className="fpl-card" style={{ padding: '24px', marginTop: '20px', border: '1px solid #2a1f00', background: '#0c0a05' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '20px', borderBottom: '1px solid #222', paddingBottom: '16px' }}>
          <div>
            <h3 style={{ color: '#d4af37', margin: '0 0 6px 0', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              📊 End of Gameweek Analysis
            </h3>
            {data.chipUsed && data.chipUsed !== 'none' && (
              <span style={{ background: data.chipUsed === '3xc' ? '#f44336' : '#d4af37', color: '#000', fontSize: '0.72rem', fontWeight: 'bold', padding: '2px 8px', borderRadius: '4px' }}>
                {data.chipUsed === '3xc' ? '👑 TRIPLE CAPTAIN' : data.chipUsed === 'bboost' ? '💪 BENCH BOOST' : data.chipUsed === 'freehit' ? '⚡ FREE HIT' : data.chipUsed === 'wildcard' ? '🔄 WILDCARD' : data.chipUsed.toUpperCase()} ACTIVE
              </span>
            )}
          </div>
        </div>

        {/* Metrics Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px', marginBottom: '22px' }}>
          <div style={{ background: '#111', border: '1px solid #222', borderRadius: '8px', padding: '12px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>GW Points</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: vsAvgColor, marginTop: '4px' }}>
              {data.actualPoints}
            </div>
            <div style={{ fontSize: '0.72rem', color: vsAvgColor }}>
              {vsAvg >= 0 ? `+${vsAvg}` : vsAvg} vs avg ({data.averagePoints})
            </div>
          </div>

          <div style={{ background: '#111', border: '1px solid #222', borderRadius: '8px', padding: '12px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Overall Rank</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: '#e0e0e0', marginTop: '4px' }}>
              {data.overallRank?.toLocaleString()}
            </div>
          </div>

          <div style={{ background: '#111', border: '1px solid #222', borderRadius: '8px', padding: '12px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Total Points</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: '#d4af37', marginTop: '4px' }}>
              {data.totalPoints}
            </div>
          </div>

          <div style={{ background: '#111', border: '1px solid #222', borderRadius: '8px', padding: '12px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>xP vs Actual</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: deltaColor, marginTop: '4px' }}>
              {data.delta >= 0 ? `+${data.delta}` : data.delta}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#888' }}>
              xP: {data.expectedPoints}
            </div>
          </div>

          <div style={{ background: '#111', border: '1px solid #222', borderRadius: '8px', padding: '12px', textAlign: 'center' }}>
            <div style={{ color: '#888', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Bank</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 'bold', color: '#00ff87', marginTop: '4px' }}>
              £{data.bank}m
            </div>
          </div>
        </div>

        {/* Captaincy Verdict */}
        {data.captaincyVerdict && (
          <div style={{
            background: data.captaincyVerdict.includes('CORRECT') ? 'rgba(0, 255, 135, 0.06)' : 'rgba(255, 68, 68, 0.06)',
            border: `1px solid ${data.captaincyVerdict.includes('CORRECT') ? 'rgba(0, 255, 135, 0.2)' : 'rgba(255, 68, 68, 0.2)'}`,
            borderRadius: '8px',
            padding: '12px 16px',
            marginBottom: '18px'
          }}>
            <div style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#d4af37', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              👑 Captaincy Verdict
            </div>
            <div style={{ color: '#e0e0e0', fontSize: '0.88rem', lineHeight: '1.5' }}>
              <div style={{ marginBottom: '4px' }}><strong style={{ color: '#fff' }}>{data.captainPick}</strong></div>
              <div style={{ color: '#ccc' }}>{data.captaincyVerdict}</div>
            </div>
          </div>
        )}

        {/* Key Findings */}
        {data.keyFindings && data.keyFindings.length > 0 && (
          <div style={{ marginBottom: '20px' }}>
            <h4 style={{ color: '#d4af37', margin: '0 0 10px 0', fontSize: '0.92rem' }}>🔑 Key Findings</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {data.keyFindings.map((finding, idx) => (
                <div key={idx} style={{
                  display: 'flex',
                  gap: '8px',
                  alignItems: 'flex-start',
                  fontSize: '0.84rem',
                  lineHeight: '1.5',
                  color: '#ccc',
                  padding: '6px 0',
                  borderBottom: idx < data.keyFindings.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none'
                }}>
                  <span style={{ color: finding.includes('DISASTER') || finding.includes('WASTED') || finding.includes('COLLAPSE') ? '#ff4444' : finding.includes('STAR') || finding.includes('BOGLE') ? '#00ff87' : '#888', flexShrink: 0 }}>•</span>
                  <span>{finding}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Lessons Learned */}
        {data.lessonsLearned && data.lessonsLearned.length > 0 && (
          <div style={{ marginBottom: '20px' }}>
            <h4 style={{ color: '#38bdf8', margin: '0 0 10px 0', fontSize: '0.92rem' }}>📚 Lessons Learned</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {data.lessonsLearned.map((lesson, idx) => (
                <div key={idx} style={{
                  background: '#0d131f',
                  border: '1px solid #1e293b',
                  borderRadius: '6px',
                  padding: '10px 12px',
                  fontSize: '0.82rem',
                  lineHeight: '1.5',
                  color: '#cbd5e1'
                }}>
                  {lesson}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Transfers Made */}
        {data.transfersMade && data.transfersMade.length > 0 && (
          <div style={{ marginBottom: '20px' }}>
            <h4 style={{ color: '#a855f7', margin: '0 0 10px 0', fontSize: '0.92rem' }}>🔄 Transfers Made This GW</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {data.transfersMade.map((transfer, idx) => (
                <div key={idx} style={{
                  background: '#111',
                  border: '1px solid #222',
                  borderRadius: '6px',
                  padding: '8px 12px',
                  fontSize: '0.84rem',
                  color: '#e0e0e0',
                  lineHeight: '1.5'
                }}>
                  {transfer}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Squad Ratings Table */}
        {data.squadRatings && Object.keys(data.squadRatings).length > 0 && (
          <div>
            <h4 style={{ color: '#d4af37', margin: '0 0 10px 0', fontSize: '0.92rem' }}>📋 Squad Player Ratings</h4>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #333' }}>
                    <th style={{ textAlign: 'left', padding: '8px', color: '#888' }}>Player</th>
                    <th style={{ textAlign: 'center', padding: '8px', color: '#888' }}>Pts</th>
                    <th style={{ textAlign: 'center', padding: '8px', color: '#888' }}>xP</th>
                    <th style={{ textAlign: 'center', padding: '8px', color: '#888' }}>Rating</th>
                    <th style={{ textAlign: 'left', padding: '8px', color: '#888' }}>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(data.squadRatings).map(([name, info]) => {
                    const ratingColor = info.rating === 'A' || info.rating === 'A+' ? '#00ff87'
                      : info.rating === 'B' || info.rating === 'B+' ? '#4ade80'
                      : info.rating === 'C' || info.rating === 'C+' ? '#fbbf24'
                      : info.rating === 'D' ? '#f97316'
                      : info.rating === 'F' ? '#ff4444'
                      : '#888';
                    return (
                      <tr key={name} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                        <td style={{ padding: '8px', color: '#fff', fontWeight: 'bold', whiteSpace: 'nowrap' }}>{name}</td>
                        <td style={{ padding: '8px', textAlign: 'center', color: '#e0e0e0' }}>{info.pts}</td>
                        <td style={{ padding: '8px', textAlign: 'center', color: '#888' }}>{info.xP}</td>
                        <td style={{ padding: '8px', textAlign: 'center' }}>
                          <span style={{
                            background: ratingColor,
                            color: '#000',
                            fontWeight: 'bold',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            fontSize: '0.78rem'
                          }}>
                            {info.rating}
                          </span>
                        </td>
                        <td style={{ padding: '8px', color: '#aaa', fontSize: '0.8rem' }}>{info.note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderPlayerAnalysis = () => {
    if (!latestAnalysis.squad || !latestAnalysis.endOfGwAnalysis) return null;

    const generatePlayerActions = (player) => {
      if (!liveData || !liveData.elements) return null;
      const liveStats = liveData.elements.find(e => e.id === player.id)?.stats;
      if (!liveStats) return null;
      
      const actions = [];
      if (liveStats.minutes > 0) actions.push(`${liveStats.minutes} mins`);
      if (liveStats.goals_scored > 0) actions.push(`${liveStats.goals_scored} Goal${liveStats.goals_scored > 1 ? 's' : ''}`);
      if (liveStats.assists > 0) actions.push(`${liveStats.assists} Assist${liveStats.assists > 1 ? 's' : ''}`);
      if (liveStats.clean_sheets > 0) actions.push(`Clean Sheet`);
      if (liveStats.saves >= 3) actions.push(`${liveStats.saves} Saves`);
      if (liveStats.penalties_saved > 0) actions.push(`Pen Saved`);
      if (liveStats.penalties_missed > 0) actions.push(`Pen Missed`);
      if (liveStats.yellow_cards > 0) actions.push(`Yellow Card`);
      if (liveStats.red_cards > 0) actions.push(`Red Card`);
      if (liveStats.own_goals > 0) actions.push(`Own Goal`);
      if (liveStats.bonus > 0) actions.push(`${liveStats.bonus} Bonus`);
      
      if (actions.length === 0) return "Did not play";
      return actions.join(', ');
    };

    return (
      <div className="fpl-card" style={{ padding: '20px', marginTop: '20px' }}>
        <h3 style={{ color: '#d4af37', margin: '0 0 15px 0', fontSize: '1rem', textTransform: 'uppercase' }}>
          Player-by-Player Post-Match Analysis
        </h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '15px' }}>
          {[...latestAnalysis.squad].sort((a, b) => {
            const actualA = getPlayerActualPoints(a) * (a.is_captain ? 2 : 1);
            const actualB = getPlayerActualPoints(b) * (b.is_captain ? 2 : 1);
            return actualB - actualA;
          }).map(player => {
            const actual = getPlayerActualPoints(player) * (player.is_captain ? 2 : 1);
            const expected = (player.expected || 0) * (player.is_captain ? 2 : 1);
            const diff = actual - expected;
            
            let verdict = '';
            let color = '#aaa';
            if (actual >= 10) {
              color = '#00ff87';
            } else if (diff >= 3 || actual >= 5) {
              color = '#4caf50';
            } else if (actual >= 2) {
              color = '#e0e0e0';
            } else {
              color = '#ff4444';
            }
            
            verdict = generatePlayerActions(player) || (actual >= 5 ? "Strong performance" : actual >= 2 ? "Played minutes" : "Blanked");

            return (
              <div key={player.id} style={{ background: '#111', padding: '12px', borderRadius: '8px', borderLeft: `3px solid ${color}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span style={{ fontWeight: 'bold', color: '#fff' }}>{player.name} {player.is_captain ? '(C)' : ''}</span>
                  <span style={{ color: color, fontWeight: 'bold' }}>{actual} pts</span>
                </div>
                <div style={{ fontSize: '0.8rem', color: '#888', marginBottom: '4px' }}>
                  Projected: {expected.toFixed(1)} | Difference: {diff > 0 ? '+' : ''}{diff.toFixed(1)}
                </div>
                <div style={{ fontSize: '0.85rem', color: '#ccc', lineHeight: '1.4' }}>
                  {verdict}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="fpl-ai-advisor">
      {layoutMode === 'all' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {renderDashboard()}
          {renderInsights()}
          {renderEndOfGwAnalysis()}
          {renderPlayerAnalysis()}
        </div>
      )}
      {layoutMode === 'dashboard' && renderDashboard()}
      {layoutMode === 'insights' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', height: '100%' }}>
          {renderInsights()}
        </div>
      )}
      {layoutMode === 'player_analysis' && (
        <>
          {renderEndOfGwAnalysis()}
          {renderPlayerAnalysis()}
        </>
      )}
    </div>
  );
};

export default AiAdvisor;
