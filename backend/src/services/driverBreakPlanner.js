/**
 * Упрощённый планировщик перерывов водителя для предпросмотра маршрута.
 * UA — мягче (до 10 ч вождения подряд), EU — правила ЕС (4.5 ч + 45 мин).
 */

function suggestDriverBreaks(durationSeconds, regime = 'UA') {
  const totalDriveMin = Math.max(0, Math.round(Number(durationSeconds || 0) / 60));
  if (totalDriveMin === 0) {
    return { regime, total_drive_minutes: 0, breaks: [], needs_daily_rest: false };
  }

  const blockDriveMin = Math.round((regime === 'EU' ? 4.5 : 10) * 60);
  const breakDurationMin = regime === 'EU' ? 45 : 30;
  const maxDailyDriveMin = Math.round((regime === 'EU' ? 9 : 10) * 60);

  const breaks = [];
  let drivenSinceBreak = 0;
  let cumulativeDrive = 0;

  for (let left = totalDriveMin; left > 0; ) {
    const chunk = Math.min(left, blockDriveMin - drivenSinceBreak);
    drivenSinceBreak += chunk;
    cumulativeDrive += chunk;
    left -= chunk;

    if (drivenSinceBreak >= blockDriveMin && left > 0) {
      breaks.push({
        type: 'mandatory_break',
        after_drive_minutes: cumulativeDrive,
        duration_minutes: breakDurationMin,
        rule: regime === 'EU' ? 'EU_4h30_break_45' : 'UA_10h_break_30',
      });
      drivenSinceBreak = 0;
    }
  }

  const needsDailyRest = totalDriveMin > maxDailyDriveMin;
  if (needsDailyRest) {
    breaks.push({
      type: 'daily_rest_warning',
      after_drive_minutes: maxDailyDriveMin,
      duration_minutes: regime === 'EU' ? 11 * 60 : 9 * 60,
      rule: regime === 'EU' ? 'EU_daily_rest_11h' : 'UA_daily_rest_9h',
      message:
        regime === 'EU'
          ? 'Время в пути превышает 9 ч вождения в сутки — нужен ежедневный отдых (мин. 11 ч) или смена водителя.'
          : 'Время в пути превышает 10 ч — рекомендуется ночной отдых или смена водителя.',
    });
  }

  return {
    regime,
    total_drive_minutes: totalDriveMin,
    breaks,
    needs_daily_rest: needsDailyRest,
  };
}

function estimateFuelLiters(distanceM, consumptionL100km) {
  const km = Number(distanceM || 0) / 1000;
  const cons = Number(consumptionL100km);
  if (!km || !Number.isFinite(cons) || cons <= 0) return null;
  return Math.round(km * (cons / 100) * 10) / 10;
}

module.exports = {
  suggestDriverBreaks,
  estimateFuelLiters,
};
