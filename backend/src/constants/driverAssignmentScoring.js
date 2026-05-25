/** Пороги для подбора водителя */
const ROUTE_LONG_KM = 2000;
const ROUTE_MEDIUM_KM = 1500;
const WEEK_MAX_KM = 2500;
const WEEK_MAX_HOURS = 70;
const MIN_EXPERIENCE_LONG_ROUTE = 3;

function scoreDriverForRoute(driver, ctx) {
  const reasons = [];
  let score = 50;

  const routeKm = ctx.planned_distance_km != null ? Number(ctx.planned_distance_km) : 0;
  const weekKm = Number(driver.distance_km) || 0;
  const weekHours = (Number(driver.drive_minutes) || 0) / 60;
  const exp = driver.experience_years != null ? Number(driver.experience_years) : 0;

  const isLongRoute = routeKm >= ROUTE_LONG_KM;
  const isMediumRoute = routeKm >= ROUTE_MEDIUM_KM && routeKm < ROUTE_LONG_KM;

  if (weekKm > WEEK_MAX_KM) {
    score -= 35;
    reasons.push(`Перевантаження за тиждень: ${Math.round(weekKm)} км`);
  } else if (weekKm > 2000) {
    score -= 18;
    reasons.push(`Високе навантаження: ${Math.round(weekKm)} км за 7 дн.`);
  } else if (weekKm < 800 && !isLongRoute) {
    score += 12;
    reasons.push('Низьке навантаження за тиждень');
  } else if (weekKm < 1500 && isLongRoute) {
    score += 8;
    reasons.push('Помірне навантаження — підходить для довгого рейсу');
  }

  if (weekHours > WEEK_MAX_HOURS) {
    score -= 30;
    reasons.push(`Багато годин за кермом: ${Math.round(weekHours)} год`);
  } else if (weekHours > 50) {
    score -= 12;
    reasons.push(`${Math.round(weekHours)} год за 7 дн.`);
  } else if (weekHours < 25 && !isLongRoute) {
    score += 8;
  }

  if (isLongRoute) {
    score += Math.min(40, exp * 8);
    if (exp >= MIN_EXPERIENCE_LONG_ROUTE) {
      reasons.push(`Стаж ${exp} років — підходить для довгого маршруту`);
    } else {
      score -= 20;
      reasons.push(`Мало стажу (${exp} років) для маршруту ${Math.round(routeKm)} км`);
    }
  } else if (isMediumRoute) {
    score += Math.min(25, exp * 4);
    if (exp >= 2) reasons.push(`Стаж ${exp} років`);
  } else if (routeKm > 0) {
    score += Math.min(12, exp * 2);
    if (weekKm < 1200) score += 10;
  } else {
    score += Math.min(15, exp * 3);
    if (weekKm < 500) score += 15;
    else if (weekKm < 1500) score += 8;
    reasons.push('Короткий/невідомий маршрут — пріоритет розвантаженню');
  }

  if (weekKm <= WEEK_MAX_KM && weekHours <= WEEK_MAX_HOURS && isLongRoute && exp >= 5) {
    score += 10;
    reasons.push('Досвідчений, без перевантаження за тиждень');
  }

  const overloaded = weekKm > WEEK_MAX_KM || weekHours > WEEK_MAX_HOURS;

  return {
    score: Math.round(score),
    reasons: reasons.slice(0, 4),
    overloaded,
    recommendable: !overloaded,
  };
}

module.exports = {
  ROUTE_LONG_KM,
  ROUTE_MEDIUM_KM,
  WEEK_MAX_KM,
  WEEK_MAX_HOURS,
  MIN_EXPERIENCE_LONG_ROUTE,
  scoreDriverForRoute,
};
