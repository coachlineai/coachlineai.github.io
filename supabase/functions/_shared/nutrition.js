export function nutritionEstimate({age,weightKg,heightCm,sex,workouts,losing}){
  const base=10*weightKg+6.25*heightCm-5*age;
  const activity={'0–2':1.3,'3–5':1.5,'6+':1.7}[workouts];
  const offsets=sex==='Male'?[5]:sex==='Female'?[-161]:[-161,5];
  return {
    intakeAt:rate=>offsets.map(offset=>Math.round((base+offset)*activity+(losing?-1:1)*rate*500)),
    canShowIntake:values=>age>=18&&weightKg>0&&heightCm>0&&values[0]>=Math.max(1500,base+offsets[0])&&values.at(-1)<=5000
  };
}

// Coaching defaults in grams per kg, indexed by the frequency selected at intake.
// Weight-management protein range: PMID 25926512. Exercise protein range: PMID 28642676.
const proteinRates = new Map([
  ['Lose weight', [1.2, 1.5, 1.6]],
  ['Maintain',    [1.0, 1.4, 1.5]],
  ['Gain weight', [1.4, 1.6, 1.8]]
]);

export function macroTargets({age, weightKg, workouts, goal}, energy) {
  const band = ['0–2','3–5','6+'].indexOf(workouts);
  const rates = proteinRates.get(goal);
  if (!(age >= 18 && weightKg > 0) || band < 0 || !rates || !energy.length ||
      !energy.every(kcal => Number.isFinite(kcal) && kcal > 0)) return [];

  const proteinGrams = weightKg * rates[band];
  return energy.map(kcal => {
    // These bounds also fit the age-18 macronutrient reference ranges.
    const proteinKcal = Math.min(kcal * 0.30, Math.max(kcal * 0.10, proteinGrams * 4));
    const fatShare = [0.32, 0.29, 0.25][band];
    const fatKcal = Math.min(kcal * fatShare, kcal * 0.55 - proteinKcal);
    return {
      protein: Math.round(proteinKcal / 4),
      carbs: Math.round((kcal - proteinKcal - fatKcal) / 4),
      fat: Math.round(fatKcal / 9)
    };
  });
}

export function formatTarget(values) {
  return [...new Set(values.map(value => value.toLocaleString()))].join('–');
}

export function coachingNutrition(row) {
  if (!row.birth_date || !row.completed_at) return null;
  const at = row.completed_at.slice(0,10);
  const age = Number(at.slice(0,4))-Number(row.birth_date.slice(0,4))-Number(at.slice(5)<row.birth_date.slice(5));
  const profile = {age,weightKg:row.weight_kg,heightCm:row.height_cm,sex:row.sex,workouts:row.workouts,
    goal:row.coaching_goal,losing:row.coaching_goal==='Lose weight'};
  return dailyTargets(profile,row.weekly_pace_lb);
}

export function dailyTargets(profile,pace=profile?.pace){
  if(!profile)return null;
  const model=nutritionEstimate(profile);
  const kcal=model.intakeAt(pace || 0);
  return model.canShowIntake(kcal) ? {dailyKcal:kcal,macroGrams:macroTargets(profile,kcal)} : null;
}
