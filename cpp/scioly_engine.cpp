#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <limits>
#include <numeric>
#include <random>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

using namespace std;

struct TournamentMeta {
  int daysBeforeRef;
  int isOnline;
  int worstDropped;
  int teamCount;
};

struct EventMeta {
  int isTrial;
};

struct CompetitorMeta {
  int programIdx;
  int matchState;
  int allowProjection;
};

struct Observation {
  int tIdx;
  int eIdx;
  int cIdx;
  int densePlace;
  int rawPlace;
  int fieldSize;
  double points;
};

static inline double clampd(double x, double lo, double hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

static inline double sigmoid(double z) {
  if (z >= 0.0) {
    double ez = exp(-z);
    return 1.0 / (1.0 + ez);
  } else {
    double ez = exp(z);
    return ez / (1.0 + ez);
  }
}

struct UnionFind {
  vector<int> parent;
  vector<int> sz;
  UnionFind(int n) : parent(n), sz(n, 1) {
    iota(parent.begin(), parent.end(), 0);
  }
  int find(int x) {
    while (parent[x] != x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }
  void unite(int a, int b) {
    a = find(a);
    b = find(b);
    if (a == b) return;
    if (sz[a] < sz[b]) swap(a, b);
    parent[b] = a;
    sz[a] += sz[b];
  }
};

struct Race {
  int tIdx;
  vector<int> comps;
  vector<int> densePlaces;
  int fieldSize;
};

struct EventModelResult {
  vector<double> theta;
  vector<double> sigma;
  vector<int> evidence;
  vector<double> legacyS;
  double kappa;
  double driftRate;
  double prevYearCorr;
  int overlapTeams;
  int outlierDownweighted;
};

// Probability that A beats B: (1 - S_B)^{3R} / ((1 - S_A)^{3R} + (1 - S_B)^{3R})
static double computeLegacyPairProb(double sA, double sB, double R = 1.0) {
  double a = pow(clampd(1.0 - sA, 1e-5, 0.9999), 3.0 * R);
  double b = pow(clampd(1.0 - sB, 1e-5, 0.9999), 3.0 * R);
  if (a + b <= 0.0) return 0.5;
  return b / (a + b);
}

static double computePairwisePLProb(double thA, double sigA, double thB, double sigB, double kappa) {
  const double pi_8 = 3.14159265358979323846 / 8.0;
  double denom = sqrt(1.0 + pi_8 * kappa * kappa * (sigA * sigA + sigB * sigB));
  double z = kappa * (thA - thB) / denom;
  return sigmoid(z);
}

static EventModelResult fitEventModels(
    int numComp,
    const vector<CompetitorMeta>& competitors,
    const vector<TournamentMeta>& tournaments,
    const vector<Race>& races,
    const vector<int>& compDistinctOfficial,
    double onlineWeight,
    double baseWeeklyDecay,
    double priorStrength,
    double carryoverWeight,
    const vector<double>& prevEvTheta,
    const vector<int>& prevEvCount,
    const vector<double>& prevOverallTheta) {
  EventModelResult res;
  res.theta.assign(numComp, 0.0);
  res.sigma.assign(numComp, 1.0 / sqrt(max(0.05, priorStrength)));
  res.evidence.assign(numComp, 0);
  res.legacyS.assign(numComp, 0.0);
  res.kappa = 1.0;
  res.driftRate = baseWeeklyDecay;
  res.prevYearCorr = 0.0;
  res.overlapTeams = 0;
  res.outlierDownweighted = 0;

  if (races.empty()) {
    // Still populate prior-year carryover theta/sigma if this event has prior-year evidence
    if (carryoverWeight > 0.0) {
      for (int c = 0; c < numComp; ++c) {
        double pSame = prevEvCount[c] > 0 ? prevEvTheta[c] : 0.0;
        double confSame = prevEvCount[c] > 0 ? (double(prevEvCount[c]) / (prevEvCount[c] + 2.0)) : 0.0;
        double wSame = confSame * 0.55;
        double wProg = (1.0 - wSame) * 0.45;
        res.theta[c] = carryoverWeight * (wSame * pSame + wProg * prevOverallTheta[c]);
        double extraPrec = carryoverWeight * (wSame * 0.70 + wProg * 0.30);
        res.sigma[c] = clampd(1.0 / sqrt(max(0.05, priorStrength + extraPrec)), 0.15, 2.2);
      }
    }
    return res;
  }

  // Estimate empirical within-season drift rate from repeat competitors in this event
  unordered_map<int, vector<pair<int, double>>> compHist;
  for (const auto& r : races) {
    double days = tournaments[r.tIdx].daysBeforeRef;
    for (size_t k = 0; k < r.comps.size(); ++k) {
      int c = r.comps[k];
      res.evidence[c]++;
      double pct = 1.0 - double(r.densePlaces[k]) / (r.fieldSize + 1.0);
      compHist[c].push_back({(int)days, pct});
    }
  }

  double driftNum = 0.0;
  double driftDen = 0.0;
  for (auto& kv : compHist) {
    auto& h = kv.second;
    if (h.size() < 2) continue;
    sort(h.begin(), h.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
    for (size_t i = 1; i < h.size(); ++i) {
      double dw = abs(h[i - 1].first - h[i].first) / 7.0;
      if (dw >= 1.0) {
        double dp = abs(h[i].second - h[i - 1].second);
        driftNum += dp;
        driftDen += dw;
      }
    }
  }
  if (driftDen > 5.0) {
    double empRate = driftNum / driftDen;
    res.driftRate = clampd(0.6 * baseWeeklyDecay + 0.4 * empRate * 0.65, 0.015, 0.075);
  }

  vector<int> activeComps;
  for (int c = 0; c < numComp; ++c) {
    if (res.evidence[c] > 0) {
      activeComps.push_back(c);
    }
  }

  // -------------------------------------------------------------------------
  // 1. Legacy Spreadsheet Model Replica
  // -------------------------------------------------------------------------
  {
    int nr = (int)races.size();
    vector<double> k_t(nr, 1.0);
    vector<double> w_num(numComp, 0.0);
    vector<double> w_den(numComp, 0.0);

    for (int iter = 0; iter < 10; ++iter) {
      for (int c : activeComps) {
        w_num[c] = 0.0;
        w_den[c] = 0.0;
      }
      for (int ri = 0; ri < nr; ++ri) {
        const auto& r = races[ri];
        double kt = k_t[ri];
        double kt2 = kt * kt;
        double weeks = max(0.0, double(tournaments[r.tIdx].daysBeforeRef) / 7.0);
        double onlineMult = tournaments[r.tIdx].isOnline ? 0.5 : 1.0;
        double wt = pow(0.95, weeks) * pow(max(2.0, double(r.fieldSize)), 0.25) * pow(kt, 0.5) * onlineMult;
        for (size_t k = 0; k < r.comps.size(); ++k) {
          int c = r.comps[k];
          double xit = clampd(1.0 - double(r.densePlaces[k]) / (r.fieldSize + 1.0), 0.002, 0.998);
          double yit = (kt2 * xit) / (1.0 + (kt2 - 1.0) * xit);
          yit = clampd(yit, 0.001, 0.999);
          double lval = log(1.0 - yit);
          w_num[c] += wt * lval * lval;
          w_den[c] += wt;
        }
      }
      for (int c : activeComps) {
        double meanSq = w_num[c] / (w_den[c] + 0.03);
        res.legacyS[c] = clampd(1.0 - exp(-sqrt(max(0.0, meanSq))), 0.001, 0.999);
      }

      double logSum = 0.0;
      for (int ri = 0; ri < nr; ++ri) {
        const auto& r = races[ri];
        double sumS = 0.0;
        for (int c : r.comps) sumS += res.legacyS[c];
        double meanS = sumS / max(1, (int)r.comps.size());
        k_t[ri] = clampd(k_t[ri] * exp(0.55 * (meanS - 0.48)), 0.4, 2.6);
        logSum += log(k_t[ri]);
      }
      double geoMean = exp(logSum / max(1, nr));
      for (int ri = 0; ri < nr; ++ri) {
        k_t[ri] = clampd(k_t[ri] / max(1e-6, geoMean), 0.4, 2.6);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. Time-Varying Bayesian Plackett-Luce + Hierarchical School Prior + Robust Crash Damping
  // -------------------------------------------------------------------------
  {
    vector<double> raceWeights(races.size(), 1.0);

    struct Stage {
      int startIdx;
      int endIdx;
    };
    vector<vector<Stage>> raceStages(races.size());
    vector<vector<double>> unitMult(races.size());

    for (size_t ri = 0; ri < races.size(); ++ri) {
      const auto& r = races[ri];
      double weeks = max(0.0, double(tournaments[r.tIdx].daysBeforeRef) / 7.0);
      double onlineMult = tournaments[r.tIdx].isOnline ? onlineWeight : 1.0;
      double specialMult = tournaments[r.tIdx].worstDropped > 0 ? 0.88 : 1.0;
      double w = exp(-res.driftRate * weeks) * onlineMult * specialMult;
      raceWeights[ri] = w;
      unitMult[ri].assign(r.comps.size(), 1.0);

      int n = (int)r.comps.size();
      int i = 0;
      while (i < n) {
        int j = i + 1;
        while (j < n && r.densePlaces[j] == r.densePlaces[i]) {
          j++;
        }
        raceStages[ri].push_back({i, j});
        i = j;
      }
    }

    auto solvePL = [&](const vector<double>& priorMean, const vector<double>& priorPrec,
                       const vector<vector<double>>& obsMult, int maxSweeps) {
      vector<double> W_win(numComp, 0.0);
      vector<vector<double>> stageGroupWeights(races.size());
      for (size_t ri = 0; ri < races.size(); ++ri) {
        const auto& r = races[ri];
        double w = raceWeights[ri];
        int n = (int)r.comps.size();
        vector<double> suffixMult(n + 1, 0.0);
        for (int k = n - 1; k >= 0; --k) {
          suffixMult[k] = suffixMult[k + 1] + obsMult[ri][k];
        }
        stageGroupWeights[ri].assign(raceStages[ri].size(), 0.0);
        for (size_t sg = 0; sg + 1 < raceStages[ri].size(); ++sg) {
          int st = raceStages[ri][sg].startIdx;
          int en = raceStages[ri][sg].endIdx;
          // If only downweighted crashed competitors remain below this stage, scale stage win/risk down proportionally
          double tailScale = clampd(suffixMult[en], 0.0, 1.0);
          double sgWeight = 0.0;
          for (int k = st; k < en; ++k) {
            double wk = obsMult[ri][k] * tailScale;
            W_win[r.comps[k]] += w * wk;
            sgWeight += wk;
          }
          stageGroupWeights[ri][sg] = sgWeight;
        }
      }

      vector<double> D_den(numComp, 0.0);
      vector<double> gamma(numComp, 1.0);
      for (int sweep = 0; sweep < maxSweeps; ++sweep) {
        for (int c : activeComps) {
          gamma[c] = exp(clampd(res.theta[c], -7.0, 7.0));
          D_den[c] = 0.0;
        }

        for (size_t ri = 0; ri < races.size(); ++ri) {
          const auto& r = races[ri];
          const auto& stages = raceStages[ri];
          if (stages.size() < 2) continue;
          double w = raceWeights[ri];
          int n = (int)r.comps.size();

          vector<double> suffixGamma(n + 1, 0.0);
          for (int k = n - 1; k >= 0; --k) {
            suffixGamma[k] = suffixGamma[k + 1] + obsMult[ri][k] * gamma[r.comps[k]];
          }

          double cumRiskCoeff = 0.0;
          for (size_t sg = 0; sg + 1 < stages.size(); ++sg) {
            int st = stages[sg].startIdx;
            int en = stages[sg].endIdx;
            double sgWeight = stageGroupWeights[ri][sg];
            double riskDenom = suffixGamma[st];
            if (riskDenom > 1e-12 && sgWeight > 0.0) {
              cumRiskCoeff += (w * sgWeight) / riskDenom;
            }
            for (int k = st; k < en; ++k) {
              D_den[r.comps[k]] += cumRiskCoeff * obsMult[ri][k];
            }
          }
          const auto& lastSt = stages.back();
          for (int k = lastSt.startIdx; k < lastSt.endIdx; ++k) {
            D_den[r.comps[k]] += cumRiskCoeff * obsMult[ri][k];
          }
        }

        double maxStep = 0.0;
        double meanTheta = 0.0;
        for (int c : activeComps) {
          double th = res.theta[c];
          double wi = W_win[c];
          double di = D_den[c];
          double mu = priorMean[c];
          double pr = priorPrec[c];
          for (int ns = 0; ns < 3; ++ns) {
            double ex = exp(clampd(th, -7.0, 7.0));
            double f = wi - pr * (th - mu) - ex * di;
            double fp = -pr - ex * di;
            double step = clampd(-f / fp, -1.0, 1.0);
            th = clampd(th + step, -7.0, 7.0);
          }
          maxStep = max(maxStep, abs(th - res.theta[c]));
          res.theta[c] = th;
          meanTheta += th;
        }
        meanTheta /= max(1, (int)activeComps.size());
        for (int c : activeComps) {
          res.theta[c] -= meanTheta;
        }
        if (maxStep < 1e-4) break;
      }
    };

    // Pass 1: Unweighted zero-centered fit to estimate school means, YoY correlation, & outlier crashes
    vector<double> zeroPrior(numComp, 0.0);
    vector<double> basePrec(numComp, priorStrength);
    solvePL(zeroPrior, basePrec, unitMult, 20);

    // Measure empirical year-over-year correlation r_e across overlapping active teams (zero leakage in backtest)
    double sumX = 0.0, sumY = 0.0, sumXX = 0.0, sumYY = 0.0, sumXY = 0.0;
    int overlapCnt = 0;
    for (int c : activeComps) {
      if (prevEvCount[c] > 0) {
        double x = prevEvTheta[c];
        double y = res.theta[c];
        sumX += x;
        sumY += y;
        sumXX += x * x;
        sumYY += y * y;
        sumXY += x * y;
        overlapCnt++;
      }
    }
    res.overlapTeams = overlapCnt;
    double learnedPersist = 0.55;
    if (overlapCnt >= 8) {
      double mx = sumX / overlapCnt;
      double my = sumY / overlapCnt;
      double cov = sumXY - overlapCnt * mx * my;
      double vx = max(1e-9, sumXX - overlapCnt * mx * mx);
      double vy = max(1e-9, sumYY - overlapCnt * my * my);
      double r = clampd(cov / sqrt(vx * vy), -0.3, 0.95);
      res.prevYearCorr = r;
      learnedPersist = clampd(0.65 * max(0.0, r) + 0.35 * 0.52, 0.15, 0.85);
    } else if (overlapCnt >= 3) {
      res.prevYearCorr = 0.50;
    }

    // Build gentle empirical Bayes school-program prior (ignoring 1-event ringers) + cross-year prior
    unordered_map<int, pair<double, double>> progAcc;
    for (int c : activeComps) {
      int p = competitors[c].programIdx;
      double wt = min(6.0, double(res.evidence[c]));
      if (compDistinctOfficial[c] <= 1) wt *= 0.15;
      progAcc[p].first += wt * res.theta[c];
      progAcc[p].second += wt;
    }

    vector<double> combinedPrior(numComp, 0.0);
    vector<double> combinedPrec(numComp, priorStrength);
    for (int c : activeComps) {
      const auto& acc = progAcc[competitors[c].programIdx];
      double schoolMean = acc.second > 0.0 ? acc.first / acc.second : 0.0;
      double currProgTerm = 0.45 * schoolMean;

      double prevTerm = 0.0;
      double extraPrec = 0.0;
      if (carryoverWeight > 0.0) {
        double confSame = prevEvCount[c] > 0 ? (double(prevEvCount[c]) / (prevEvCount[c] + 2.0)) : 0.0;
        double wSame = confSame * learnedPersist;
        double wProg = (1.0 - wSame) * 0.42;
        double evContribution = prevEvCount[c] > 0 ? prevEvTheta[c] : 0.0;
        prevTerm = carryoverWeight * (wSame * evContribution + wProg * prevOverallTheta[c]);
        extraPrec = carryoverWeight * (wSame * 0.85 + wProg * 0.35);
      }

      combinedPrior[c] = currProgTerm + prevTerm;
      combinedPrec[c] = priorStrength + extraPrec;
    }

    // Asymmetric Student-t / IRLS downweighting for broken-build / extreme bad-day placements
    vector<vector<double>> robustMult = unitMult;
    for (int irls = 0; irls < 2; ++irls) {
      res.outlierDownweighted = 0;
      for (size_t ri = 0; ri < races.size(); ++ri) {
        const auto& r = races[ri];
        int n = (int)r.comps.size();
        if (n < 6) continue;
        for (int k = 0; k < n; ++k) {
          int c = r.comps[k];
          if (res.evidence[c] < 2) continue;
          double expRank = 1.0;
          double thC = res.theta[c];
          for (int m = 0; m < n; ++m) {
            if (m == k) continue;
            expRank += sigmoid(res.theta[r.comps[m]] - thC);
          }
          double underperf = (double(r.densePlaces[k]) - expRank) / max(4.0, double(r.fieldSize));
          if (underperf > 0.22) {
            double ex = (underperf - 0.20) / 0.14;
            double mult = clampd(1.0 / (1.0 + ex * ex * ex), 0.015, 1.0);
            robustMult[ri][k] = mult;
            if (mult < 0.85) res.outlierDownweighted++;
          } else {
            robustMult[ri][k] = 1.0;
          }
        }
      }
      // Refine MAP estimate with combined hierarchical + cross-year prior & broken-build damping
      solvePL(combinedPrior, combinedPrec, robustMult, 14);
    }

    // Also set prior theta for any unobserved competitor from its school-program mean + prev-year carryover
    for (int c = 0; c < numComp; ++c) {
      if (res.evidence[c] == 0) {
        double currSchoolTerm = 0.0;
        auto it = progAcc.find(competitors[c].programIdx);
        if (it != progAcc.end() && it->second.second > 0.0) {
          currSchoolTerm = 0.42 * (it->second.first / it->second.second);
        }
        double prevTerm = 0.0;
        double extraPrec = 0.0;
        if (carryoverWeight > 0.0) {
          double confSame = prevEvCount[c] > 0 ? (double(prevEvCount[c]) / (prevEvCount[c] + 2.0)) : 0.0;
          double wSame = confSame * learnedPersist;
          double wProg = (1.0 - wSame) * 0.42;
          double evContribution = prevEvCount[c] > 0 ? prevEvTheta[c] : 0.0;
          prevTerm = carryoverWeight * (wSame * evContribution + wProg * prevOverallTheta[c]);
          extraPrec = carryoverWeight * (wSame * 0.70 + wProg * 0.30);
        }
        res.theta[c] = currSchoolTerm + prevTerm;
        combinedPrec[c] = priorStrength + extraPrec;
      }
    }

    // Compute exact diagonal Fisher Information / negative Hessian for Laplace posterior sigma
    vector<double> hess(numComp, priorStrength);
    for (int c = 0; c < numComp; ++c) {
      hess[c] = combinedPrec[c];
    }
    vector<double> gamma(numComp, 1.0);
    for (int c : activeComps) {
      gamma[c] = exp(clampd(res.theta[c], -7.0, 7.0));
    }
    for (size_t ri = 0; ri < races.size(); ++ri) {
      const auto& r = races[ri];
      const auto& stages = raceStages[ri];
      if (stages.size() < 2) continue;
      double w = raceWeights[ri];
      int n = (int)r.comps.size();

      vector<double> suffixGamma(n + 1, 0.0);
      vector<double> suffixMult(n + 1, 0.0);
      for (int k = n - 1; k >= 0; --k) {
        suffixMult[k] = suffixMult[k + 1] + robustMult[ri][k];
        suffixGamma[k] = suffixGamma[k + 1] + robustMult[ri][k] * gamma[r.comps[k]];
      }

      double cumInvS = 0.0;
      double cumInvS2 = 0.0;
      for (size_t sg = 0; sg + 1 < stages.size(); ++sg) {
        int st = stages[sg].startIdx;
        int en = stages[sg].endIdx;
        double tailScale = clampd(suffixMult[en], 0.0, 1.0);
        double sgWeight = 0.0;
        for (int k = st; k < en; ++k) sgWeight += robustMult[ri][k] * tailScale;
        double S = suffixGamma[st];
        if (S > 1e-12 && sgWeight > 0.0) {
          double wg = w * sgWeight;
          cumInvS += wg / S;
          cumInvS2 += wg / (S * S);
        }
        for (int k = st; k < en; ++k) {
          int c = r.comps[k];
          double gc = robustMult[ri][k] * gamma[c];
          hess[c] += max(0.0, gc * cumInvS - gc * gc * cumInvS2);
        }
      }
      const auto& lastSt = stages.back();
      for (int k = lastSt.startIdx; k < lastSt.endIdx; ++k) {
        int c = r.comps[k];
        double gc = robustMult[ri][k] * gamma[c];
        hess[c] += max(0.0, gc * cumInvS - gc * gc * cumInvS2);
      }
    }

    for (int c = 0; c < numComp; ++c) {
      res.sigma[c] = clampd(1.0 / sqrt(max(0.05, hess[c])), 0.10, 2.2);
    }

    // Empirical 1D calibration of kappa_e on observed pairs in races
    double bestKappa = 1.25;
    double bestLL = -1e18;
    for (double candK = 0.75; candK <= 2.45; candK += 0.15) {
      double ll = 0.0;
      for (size_t ri = 0; ri < races.size(); ++ri) {
        const auto& r = races[ri];
        double w = raceWeights[ri];
        int n = (int)r.comps.size();
        int step = max(1, n / 12);
        for (int i = 0; i < n; i += step) {
          for (int j = i + 1; j < n; j += step) {
            if (r.densePlaces[i] == r.densePlaces[j]) continue;
            int ci = r.comps[i];
            int cj = r.comps[j];
            double p = computePairwisePLProb(res.theta[ci], res.sigma[ci], res.theta[cj], res.sigma[cj], candK);
            ll += w * log(clampd(p, 1e-6, 1.0 - 1e-6));
          }
        }
      }
      ll -= 0.5 * (candK - 1.0) * (candK - 1.0);
      if (ll > bestLL) {
        bestLL = ll;
        bestKappa = candK;
      }
    }
    res.kappa = bestKappa;
  }

  return res;
}

static void jsonEscape(const string& s, ostream& os) {
  os << '"';
  for (unsigned char c : s) {
    if (c == '"') os << "\\\"";
    else if (c == '\\') os << "\\\\";
    else if (c == '\b') os << "\\b";
    else if (c == '\f') os << "\\f";
    else if (c == '\n') os << "\\n";
    else if (c == '\r') os << "\\r";
    else if (c == '\t') os << "\\t";
    else if (c < 0x20) {
      os << "\\u00" << hex << setw(2) << setfill('0') << (int)c << dec;
    } else {
      os << c;
    }
  }
  os << '"';
}

struct SimOutput {
  vector<double> expectedScore;
  vector<double> medianScore;
  vector<double> low80;
  vector<double> high80;
  vector<double> winProb;
  vector<double> top5Prob;
  vector<double> top10Prob;
  vector<vector<int>> histCounts;
  double histMin = 0.0;
  double histStep = 25.0;
  int histBins = 10;
};

static SimOutput runMonteCarlo(
    const vector<int>& pool,
    const vector<int>& simEvents,
    const vector<EventModelResult>& eventModels,
    int worstDropped,
    int nSims) {
  int M = (int)pool.size();
  int E = (int)simEvents.size();
  SimOutput out;
  out.expectedScore.assign(M, 0.0);
  out.medianScore.assign(M, 0.0);
  out.low80.assign(M, 0.0);
  out.high80.assign(M, 0.0);
  out.winProb.assign(M, 0.0);
  out.top5Prob.assign(M, 0.0);
  out.top10Prob.assign(M, 0.0);

  if (M == 0 || E == 0) return out;

  mt19937 rng(20260522);
  normal_distribution<double> norm01(0.0, 1.0);
  uniform_real_distribution<double> uni(1e-7, 1.0 - 1e-7);

  vector<vector<double>> teamScores(M, vector<double>(nSims, 0.0));
  vector<double> latent(M, 0.0);
  vector<int> idxOrder(M);
  iota(idxOrder.begin(), idxOrder.end(), 0);
  vector<vector<int>> perTeamEventPlaces(M, vector<int>(E, 1));
  vector<double> simTotals(M, 0.0);
  vector<int> rankOrder(M);

  // Correlated team-day form widens prediction intervals without washing out event separation
  const double dayCorrSigma = 0.34;
  const double procSigma = 0.08;

  for (int s = 0; s < nSims; ++s) {
    vector<double> dayShock(M);
    for (int i = 0; i < M; ++i) dayShock[i] = dayCorrSigma * norm01(rng);

    for (int ei = 0; ei < E; ++ei) {
      int e = simEvents[ei];
      double invK = 1.0 / max(0.35, eventModels[e].kappa);
      for (int i = 0; i < M; ++i) {
        int c = pool[i];
        double predictiveSig = sqrt(eventModels[e].sigma[c] * eventModels[e].sigma[c] + procSigma * procSigma);
        double th = eventModels[e].theta[c] + predictiveSig * norm01(rng);
        double u = uni(rng);
        double gumbel = -log(-log(u)) * invK;
        latent[i] = th + dayShock[i] + gumbel;
      }
      iota(idxOrder.begin(), idxOrder.end(), 0);
      sort(idxOrder.begin(), idxOrder.end(), [&](int a, int b) { return latent[a] > latent[b]; });
      for (int r = 0; r < M; ++r) {
        perTeamEventPlaces[idxOrder[r]][ei] = r + 1;
      }
    }

    for (int i = 0; i < M; ++i) {
      if (worstDropped > 0 && worstDropped < E) {
        sort(perTeamEventPlaces[i].begin(), perTeamEventPlaces[i].end());
        double tot = 0.0;
        for (int ei = 0; ei < E - worstDropped; ++ei) tot += perTeamEventPlaces[i][ei];
        simTotals[i] = tot;
      } else {
        double tot = 0.0;
        for (int ei = 0; ei < E; ++ei) tot += perTeamEventPlaces[i][ei];
        simTotals[i] = tot;
      }
      teamScores[i][s] = simTotals[i];
    }

    iota(rankOrder.begin(), rankOrder.end(), 0);
    sort(rankOrder.begin(), rankOrder.end(), [&](int a, int b) { return simTotals[a] < simTotals[b]; });
    if (M >= 1) out.winProb[rankOrder[0]] += 1.0;
    for (int r = 0; r < min(5, M); ++r) out.top5Prob[rankOrder[r]] += 1.0;
    for (int r = 0; r < min(10, M); ++r) out.top10Prob[rankOrder[r]] += 1.0;
  }

  double globalMin = 1e18, globalMax = -1e18;
  for (int i = 0; i < M; ++i) {
    out.winProb[i] /= nSims;
    out.top5Prob[i] /= nSims;
    out.top10Prob[i] /= nSims;
    double sum = 0.0;
    for (double v : teamScores[i]) sum += v;
    out.expectedScore[i] = sum / nSims;

    vector<double> sortedScores = teamScores[i];
    sort(sortedScores.begin(), sortedScores.end());
    out.low80[i] = sortedScores[(int)floor(0.10 * (nSims - 1))];
    out.medianScore[i] = sortedScores[(int)floor(0.50 * (nSims - 1))];
    out.high80[i] = sortedScores[(int)floor(0.90 * (nSims - 1))];
    globalMin = min(globalMin, sortedScores.front());
    globalMax = max(globalMax, sortedScores.back());
  }

  out.histBins = 10;
  out.histMin = floor(globalMin / 10.0) * 10.0;
  double span = max(40.0, ceil((globalMax - out.histMin) / 10.0) * 10.0);
  out.histStep = max(5.0, ceil(span / out.histBins));
  out.histCounts.assign(M, vector<int>(out.histBins, 0));
  for (int i = 0; i < M; ++i) {
    for (double v : teamScores[i]) {
      int b = (int)floor((v - out.histMin) / out.histStep);
      b = max(0, min(out.histBins - 1, b));
      out.histCounts[i][b]++;
    }
  }
  return out;
}

static double spearmanCorr(const vector<double>& a, const vector<double>& b) {
  int n = (int)a.size();
  if (n < 2) return 0.0;
  auto toRanks = [&](const vector<double>& v) {
    vector<int> idx(n);
    iota(idx.begin(), idx.end(), 0);
    sort(idx.begin(), idx.end(), [&](int i, int j) { return v[i] < v[j]; });
    vector<double> r(n);
    int i = 0;
    while (i < n) {
      int j = i + 1;
      while (j < n && abs(v[idx[j]] - v[idx[i]]) < 1e-9) j++;
      double avgRank = 0.5 * (i + j - 1) + 1.0;
      for (int k = i; k < j; ++k) r[idx[k]] = avgRank;
      i = j;
    }
    return r;
  };
  vector<double> ra = toRanks(a);
  vector<double> rb = toRanks(b);
  double ma = accumulate(ra.begin(), ra.end(), 0.0) / n;
  double mb = accumulate(rb.begin(), rb.end(), 0.0) / n;
  double num = 0.0, da = 0.0, db = 0.0;
  for (int i = 0; i < n; ++i) {
    double xa = ra[i] - ma;
    double xb = rb[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  double denom = sqrt(da * db);
  return denom > 1e-12 ? num / denom : 0.0;
}

static double kendallTau(const vector<double>& a, const vector<double>& b) {
  int n = (int)a.size();
  if (n < 2) return 0.0;
  long long conc = 0, disc = 0;
  for (int i = 0; i < n; ++i) {
    for (int j = i + 1; j < n; ++j) {
      double da = a[i] - a[j];
      double db = b[i] - b[j];
      if (abs(da) < 1e-9 || abs(db) < 1e-9) continue;
      if (da * db > 0) conc++;
      else disc++;
    }
  }
  long long tot = conc + disc;
  return tot > 0 ? double(conc - disc) / double(tot) : 0.0;
}

int main() {
  ios::sync_with_stdio(false);
  cin.tie(nullptr);

  string tag, mode;
  double onlineWeight = 0.72, weeklyDecay = 0.035, priorStrength = 0.40, carryoverWeight = 0.45;
  int targetTourneyIdx = -1;
  if (!(cin >> tag >> mode >> onlineWeight >> weeklyDecay >> priorStrength >> targetTourneyIdx >> carryoverWeight)) {
    cerr << "Invalid header\n";
    return 1;
  }

  string ctag;
  int numT, numE, numC, numO, numEvPriors = 0, numCompPriors = 0;
  if (!(cin >> ctag >> numT >> numE >> numC >> numO >> numEvPriors >> numCompPriors)) {
    cerr << "Invalid counts\n";
    return 1;
  }

  vector<TournamentMeta> tournaments(numT);
  for (int i = 0; i < numT; ++i) {
    cin >> tournaments[i].daysBeforeRef >> tournaments[i].isOnline >> tournaments[i].worstDropped >> tournaments[i].teamCount;
  }

  vector<EventMeta> events(numE);
  for (int i = 0; i < numE; ++i) {
    cin >> events[i].isTrial;
  }

  vector<CompetitorMeta> competitors(numC);
  for (int i = 0; i < numC; ++i) {
    cin >> competitors[i].programIdx >> competitors[i].matchState >> competitors[i].allowProjection;
  }

  vector<Observation> obs(numO);
  for (int i = 0; i < numO; ++i) {
    cin >> obs[i].tIdx >> obs[i].eIdx >> obs[i].cIdx >> obs[i].densePlace >> obs[i].rawPlace >> obs[i].fieldSize >> obs[i].points;
  }

  vector<double> prevOverallTheta(numC, 0.0);
  for (int i = 0; i < numCompPriors; ++i) {
    int cIdx = 0;
    double th = 0.0;
    if (cin >> cIdx >> th) {
      if (cIdx >= 0 && cIdx < numC) prevOverallTheta[cIdx] = th;
    }
  }

  vector<vector<double>> prevEvTheta(numE, vector<double>(numC, 0.0));
  vector<vector<int>> prevEvCount(numE, vector<int>(numC, 0));
  for (int i = 0; i < numEvPriors; ++i) {
    int eIdx = 0, cIdx = 0, evCnt = 0;
    double th = 0.0;
    if (cin >> eIdx >> cIdx >> th >> evCnt) {
      if (eIdx >= 0 && eIdx < numE && cIdx >= 0 && cIdx < numC) {
        prevEvTheta[eIdx][cIdx] = th;
        prevEvCount[eIdx][cIdx] = evCnt;
      }
    }
  }

  int cutoffDays = (mode == "BACKTEST" && targetTourneyIdx >= 0 && targetTourneyIdx < numT)
                       ? tournaments[targetTourneyIdx].daysBeforeRef
                       : -1;

  vector<unordered_map<int, Race>> eventTourneyRaces(numE);
  vector<unordered_map<int, Race>> targetEventRaces(numE);
  vector<int> trainObservedCount(numC, 0);
  vector<int> trainTourneySeen(numC, 0);
  vector<vector<int>> compEventSeen(numC, vector<int>(numE, 0));
  vector<int> compDistinctOfficial(numC, 0);
  vector<unordered_map<int, int>> compTourneySet(numC);

  UnionFind uf(numC);
  unordered_map<int, vector<int>> tourneyParticipants;

  for (const auto& o : obs) {
    bool isTarget = (mode == "BACKTEST" && o.tIdx == targetTourneyIdx);
    bool isTrain = true;
    if (mode == "BACKTEST") {
      if (o.tIdx == targetTourneyIdx || tournaments[o.tIdx].daysBeforeRef <= cutoffDays) {
        isTrain = false;
      }
    }
    if (isTarget) {
      auto& r = targetEventRaces[o.eIdx][o.tIdx];
      r.tIdx = o.tIdx;
      r.fieldSize = o.fieldSize;
      r.comps.push_back(o.cIdx);
      r.densePlaces.push_back(o.densePlace);
    } else if (isTrain) {
      auto& r = eventTourneyRaces[o.eIdx][o.tIdx];
      r.tIdx = o.tIdx;
      r.fieldSize = o.fieldSize;
      r.comps.push_back(o.cIdx);
      r.densePlaces.push_back(o.densePlace);
      trainObservedCount[o.cIdx]++;
      if (!events[o.eIdx].isTrial && !compEventSeen[o.cIdx][o.eIdx]) {
        compEventSeen[o.cIdx][o.eIdx] = 1;
        compDistinctOfficial[o.cIdx]++;
      }
      if (compTourneySet[o.cIdx].find(o.tIdx) == compTourneySet[o.cIdx].end()) {
        compTourneySet[o.cIdx][o.tIdx] = 1;
        trainTourneySeen[o.cIdx]++;
        tourneyParticipants[o.tIdx].push_back(o.cIdx);
      }
    }
  }

  for (const auto& kv : tourneyParticipants) {
    const auto& vec = kv.second;
    for (size_t i = 1; i < vec.size(); ++i) {
      uf.unite(vec[0], vec[i]);
    }
  }

  int maxCompSize = 1;
  int numNonTrivialComps = 0;
  vector<int> rootSeen(numC, 0);
  for (int c = 0; c < numC; ++c) {
    if (trainObservedCount[c] > 0) {
      int rt = uf.find(c);
      if (!rootSeen[rt]) {
        rootSeen[rt] = 1;
        numNonTrivialComps++;
        maxCompSize = max(maxCompSize, uf.sz[rt]);
      }
    }
  }

  // Fit all events (do NOT move races out of eventTourneyRaces so Recency Baseline can read them too!)
  vector<EventModelResult> eventModels(numE);
  int totalOutlierDownweighted = 0;
  for (int e = 0; e < numE; ++e) {
    vector<Race> races;
    races.reserve(eventTourneyRaces[e].size());
    for (auto& kv : eventTourneyRaces[e]) {
      if (kv.second.comps.size() >= 2) {
        vector<pair<int, int>> pairs;
        pairs.reserve(kv.second.comps.size());
        for (size_t i = 0; i < kv.second.comps.size(); ++i) {
          pairs.push_back({kv.second.densePlaces[i], kv.second.comps[i]});
        }
        sort(pairs.begin(), pairs.end());
        for (size_t i = 0; i < pairs.size(); ++i) {
          kv.second.densePlaces[i] = pairs[i].first;
          kv.second.comps[i] = pairs[i].second;
        }
        races.push_back(kv.second);
      }
    }
    eventModels[e] = fitEventModels(
        numC, competitors, tournaments, races, compDistinctOfficial,
        onlineWeight, weeklyDecay, priorStrength, carryoverWeight,
        prevEvTheta[e], prevEvCount[e], prevOverallTheta);
    totalOutlierDownweighted += eventModels[e].outlierDownweighted;

    for (int c = 0; c < numC; ++c) {
      int csz = uf.sz[uf.find(c)];
      if (trainObservedCount[c] > 0 && maxCompSize >= 10 && csz < maxCompSize * 0.15) {
        eventModels[e].sigma[c] = clampd(eventModels[e].sigma[c] * 1.32, 0.10, 2.2);
        if (trainTourneySeen[c] <= 1) {
          eventModels[e].theta[c] *= 0.80;
        }
      }
    }
  }

  if (mode == "ANALYZE") {
    // Pick up to 23 core official events ordered by tournament frequency in the season
    vector<int> allNonTrial;
    for (int e = 0; e < numE; ++e) {
      if (!events[e].isTrial && !eventTourneyRaces[e].empty()) allNonTrial.push_back(e);
    }
    sort(allNonTrial.begin(), allNonTrial.end(), [&](int a, int b) {
      return eventTourneyRaces[a].size() > eventTourneyRaces[b].size();
    });
    int coreCap = min((int)allNonTrial.size(), 23);
    vector<int> officialEvents(allNonTrial.begin(), allNonTrial.begin() + coreCap);
    if (officialEvents.empty()) {
      for (int e = 0; e < numE; ++e) officialEvents.push_back(e);
    }

    // Drop teams with only 1 event (or ultra-sparse < 4 events when full 10+ event slate exists)
    // while allowing Div B unplayed prior-year contenders (allowProjection == 1) when carryover > 0.
    int minDistinctOverall = ((int)officialEvents.size() >= 10) ? 4 : ((int)officialEvents.size() >= 3 ? 2 : 1);
    int minDistinctEvent = ((int)officialEvents.size() >= 3) ? 2 : 1;
    int singleEventDroppedCount = 0;
    int divBPreseasonProjectedCount = 0;

    vector<int> activeMatch;
    for (int c = 0; c < numC; ++c) {
      if (!competitors[c].matchState) continue;
      if (trainObservedCount[c] > 0) {
        if (compDistinctOfficial[c] < minDistinctOverall && compDistinctOfficial[c] > 0) {
          singleEventDroppedCount++;
          continue;
        }
        if (compDistinctOfficial[c] == 0 && !events.empty()) {
          singleEventDroppedCount++;
          continue;
        }
        activeMatch.push_back(c);
      } else if (competitors[c].allowProjection == 1 && carryoverWeight > 0.0) {
        activeMatch.push_back(c);
        divBPreseasonProjectedCount++;
      }
    }

    vector<double> prelimMeanTheta(numC, 0.0);
    for (int c : activeMatch) {
      double s = 0.0;
      for (int e : officialEvents) s += eventModels[e].theta[c];
      prelimMeanTheta[c] = s / max(1, (int)officialEvents.size());
    }
    sort(activeMatch.begin(), activeMatch.end(), [&](int a, int b) {
      return prelimMeanTheta[a] > prelimMeanTheta[b];
    });

    int simPoolSize = min((int)activeMatch.size(), 60);
    vector<int> simPool(activeMatch.begin(), activeMatch.begin() + simPoolSize);

    int rankCap = min((int)activeMatch.size(), 220);
    vector<int> topComps(activeMatch.begin(), activeMatch.begin() + rankCap);

    vector<vector<int>> plEventRank(numE, vector<int>(numC, 0));
    vector<vector<double>> plEventExpPlace(numE, vector<double>(numC, 0.0));
    vector<vector<double>> plEventLow80(numE, vector<double>(numC, 0.0));
    vector<vector<double>> plEventHigh80(numE, vector<double>(numC, 0.0));
    vector<vector<int>> legEventRank(numE, vector<int>(numC, 0));
    vector<vector<double>> legEventExpPlace(numE, vector<double>(numC, 0.0));

    for (int e = 0; e < numE; ++e) {
      vector<int> evOrder;
      for (int c : activeMatch) {
        if (eventModels[e].evidence[c] > 0 && compDistinctOfficial[c] >= minDistinctEvent) {
          evOrder.push_back(c);
        } else if (competitors[c].allowProjection == 1 && trainObservedCount[c] == 0 && carryoverWeight > 0.0) {
          evOrder.push_back(c);
        }
      }
      sort(evOrder.begin(), evOrder.end(), [&](int a, int b) {
        return eventModels[e].theta[a] > eventModels[e].theta[b];
      });
      for (size_t i = 0; i < evOrder.size(); ++i) plEventRank[e][evOrder[i]] = (int)i + 1;

      vector<int> legOrder = evOrder;
      sort(legOrder.begin(), legOrder.end(), [&](int a, int b) {
        return eventModels[e].legacyS[a] > eventModels[e].legacyS[b];
      });
      for (size_t i = 0; i < legOrder.size(); ++i) legEventRank[e][legOrder[i]] = (int)i + 1;

      for (int c : topComps) {
        double expP = 1.0;
        double varP = 0.0;
        double legExp = 1.0;
        for (int j : simPool) {
          if (j == c) continue;
          double p_j_beats_c = computePairwisePLProb(
              eventModels[e].theta[j], eventModels[e].sigma[j],
              eventModels[e].theta[c], eventModels[e].sigma[c],
              eventModels[e].kappa);
          expP += p_j_beats_c;
          varP += p_j_beats_c * (1.0 - p_j_beats_c);
          // P(j > c) in Legacy formula: pass (j, c)!
          legExp += computeLegacyPairProb(eventModels[e].legacyS[j], eventModels[e].legacyS[c], 1.0);
        }
        double sdP = sqrt(varP);
        plEventExpPlace[e][c] = expP;
        plEventLow80[e][c] = max(1.0, expP - 1.2816 * sdP);
        plEventHigh80[e][c] = min(double(max(1, simPoolSize)), expP + 1.2816 * sdP);
        legEventExpPlace[e][c] = legExp;
      }
    }

    SimOutput sim = runMonteCarlo(simPool, officialEvents, eventModels, 0, 2000);
    unordered_map<int, int> poolPos;
    for (int i = 0; i < simPoolSize; ++i) poolPos[simPool[i]] = i;

    vector<double> plOverallScore(numC, 0.0);
    vector<double> plMedScore(numC, 0.0);
    vector<double> plLow80Score(numC, 0.0);
    vector<double> plHigh80Score(numC, 0.0);
    vector<double> plWinP(numC, 0.0);
    vector<double> plTop5P(numC, 0.0);
    vector<double> plTop10P(numC, 0.0);
    vector<double> legOverallScore(numC, 0.0);
    vector<double> meanSigma(numC, 0.0);

    for (int c : topComps) {
      double sLeg = 0.0;
      double sSig = 0.0;
      double analyticExp = 0.0;
      double analyticVar = 0.0;
      for (int e : officialEvents) {
        sLeg += legEventExpPlace[e][c];
        sSig += eventModels[e].sigma[c];
        analyticExp += plEventExpPlace[e][c];
        double sdE = (plEventHigh80[e][c] - plEventLow80[e][c]) / 2.5632;
        analyticVar += sdE * sdE;
      }
      legOverallScore[c] = sLeg;
      meanSigma[c] = sSig / max(1, (int)officialEvents.size());
      auto it = poolPos.find(c);
      if (it != poolPos.end()) {
        int idx = it->second;
        plOverallScore[c] = sim.expectedScore[idx];
        plMedScore[c] = sim.medianScore[idx];
        plLow80Score[c] = sim.low80[idx];
        plHigh80Score[c] = sim.high80[idx];
        plWinP[c] = sim.winProb[idx];
        plTop5P[c] = sim.top5Prob[idx];
        plTop10P[c] = sim.top10Prob[idx];
      } else {
        plOverallScore[c] = analyticExp;
        plMedScore[c] = analyticExp;
        double sdTot = sqrt(analyticVar * 2.2);
        plLow80Score[c] = max(double(officialEvents.size()), analyticExp - 1.2816 * sdTot);
        plHigh80Score[c] = analyticExp + 1.2816 * sdTot;
      }
    }

    vector<int> plRankOrder = topComps;
    sort(plRankOrder.begin(), plRankOrder.end(), [&](int a, int b) {
      return plOverallScore[a] < plOverallScore[b];
    });
    vector<int> legRankOrder = topComps;
    sort(legRankOrder.begin(), legRankOrder.end(), [&](int a, int b) {
      return legOverallScore[a] < legOverallScore[b];
    });
    vector<int> legOverallRank(numC, 0);
    for (size_t i = 0; i < legRankOrder.size(); ++i) legOverallRank[legRankOrder[i]] = (int)i + 1;

    // Compute E x E cross-event skill correlation matrix across active multi-event teams
    int EC = (int)officialEvents.size();
    vector<vector<double>> corrMat(EC, vector<double>(EC, 0.0));
    vector<vector<int>> overlapMat(EC, vector<int>(EC, 0));
    for (int i = 0; i < EC; ++i) {
      int ea = officialEvents[i];
      for (int j = i; j < EC; ++j) {
        int eb = officialEvents[j];
        double sx = 0.0, sy = 0.0, sxx = 0.0, syy = 0.0, sxy = 0.0;
        int cnt = 0;
        for (int c = 0; c < numC; ++c) {
          if (compDistinctOfficial[c] < minDistinctEvent) continue;
          if (eventModels[ea].evidence[c] > 0 && eventModels[eb].evidence[c] > 0) {
            double x = eventModels[ea].theta[c];
            double y = eventModels[eb].theta[c];
            sx += x;
            sy += y;
            sxx += x * x;
            syy += y * y;
            sxy += x * y;
            cnt++;
          }
        }
        overlapMat[i][j] = cnt;
        overlapMat[j][i] = cnt;
        double r = 0.0;
        if (i == j) {
          r = cnt > 0 ? 1.0 : 0.0;
        } else if (cnt >= 5) {
          double mx = sx / cnt, my = sy / cnt;
          double cov = sxy - cnt * mx * my;
          double vx = max(1e-9, sxx - cnt * mx * mx);
          double vy = max(1e-9, syy - cnt * my * my);
          r = clampd(cov / sqrt(vx * vy), -1.0, 1.0);
        }
        corrMat[i][j] = r;
        corrMat[j][i] = r;
      }
    }

    cout << fixed << setprecision(4);
    cout << "{\n";
    cout << "  \"graphComponents\": " << numNonTrivialComps << ",\n";
    cout << "  \"largestComponentTeams\": " << maxCompSize << ",\n";
    cout << "  \"simPoolSize\": " << simPoolSize << ",\n";
    cout << "  \"singleEventDroppedCount\": " << singleEventDroppedCount << ",\n";
    cout << "  \"outlierPlacementsDownweighted\": " << totalOutlierDownweighted << ",\n";
    cout << "  \"divBPreseasonProjectedCount\": " << divBPreseasonProjectedCount << ",\n";
    cout << "  \"histMin\": " << sim.histMin << ",\n";
    cout << "  \"histStep\": " << sim.histStep << ",\n";
    cout << "  \"histBins\": " << sim.histBins << ",\n";
    cout << "  \"eventMeta\": [";
    for (int e = 0; e < numE; ++e) {
      if (e > 0) cout << ",";
      cout << "{\"eIdx\":" << e
           << ",\"kappa\":" << eventModels[e].kappa
           << ",\"driftRate\":" << eventModels[e].driftRate
           << ",\"prevYearCorr\":" << eventModels[e].prevYearCorr
           << ",\"overlapTeams\":" << eventModels[e].overlapTeams << "}";
    }
    cout << "],\n";

    cout << "  \"eventCorrelations\": {\n";
    cout << "    \"eIdxs\": [";
    for (int i = 0; i < EC; ++i) {
      if (i > 0) cout << ",";
      cout << officialEvents[i];
    }
    cout << "],\n    \"matrix\": [";
    for (int i = 0; i < EC; ++i) {
      if (i > 0) cout << ",";
      cout << "[";
      for (int j = 0; j < EC; ++j) {
        if (j > 0) cout << ",";
        cout << corrMat[i][j];
      }
      cout << "]";
    }
    cout << "],\n    \"overlaps\": [";
    for (int i = 0; i < EC; ++i) {
      if (i > 0) cout << ",";
      cout << "[";
      for (int j = 0; j < EC; ++j) {
        if (j > 0) cout << ",";
        cout << overlapMat[i][j];
      }
      cout << "]";
    }
    cout << "]\n  },\n";

    cout << "  \"overall\": [\n";
    for (size_t i = 0; i < plRankOrder.size(); ++i) {
      int c = plRankOrder[i];
      if (i > 0) cout << ",\n";
      cout << "    {\"cIdx\":" << c
           << ",\"rank\":" << (i + 1)
           << ",\"expectedScore\":" << plOverallScore[c]
           << ",\"medianScore\":" << plMedScore[c]
           << ",\"low80\":" << plLow80Score[c]
           << ",\"high80\":" << plHigh80Score[c]
           << ",\"meanSigma\":" << meanSigma[c]
           << ",\"winProb\":" << plWinP[c]
           << ",\"top5Prob\":" << plTop5P[c]
           << ",\"top10Prob\":" << plTop10P[c]
           << ",\"compSize\":" << uf.sz[uf.find(c)]
           << ",\"legacyRank\":" << legOverallRank[c]
           << ",\"legacyScore\":" << legOverallScore[c]
           << ",\"hist\":[";
      auto itp = poolPos.find(c);
      if (itp != poolPos.end()) {
        const auto& hc = sim.histCounts[itp->second];
        for (int b = 0; b < sim.histBins; ++b) {
          if (b > 0) cout << ",";
          cout << hc[b];
        }
      }
      cout << "]}";
    }
    cout << "\n  ],\n";

    cout << "  \"events\": {\n";
    for (int e = 0; e < numE; ++e) {
      if (e > 0) cout << ",\n";
      cout << "    \"" << e << "\": [";
      vector<int> evList;
      for (int c : activeMatch) {
        if (eventModels[e].evidence[c] > 0) {
          evList.push_back(c);
        } else if (competitors[c].allowProjection == 1 && trainObservedCount[c] == 0 && carryoverWeight > 0.0) {
          evList.push_back(c);
        }
      }
      sort(evList.begin(), evList.end(), [&](int a, int b) {
        return eventModels[e].theta[a] > eventModels[e].theta[b];
      });
      int cap = min((int)evList.size(), 120);
      for (int i = 0; i < cap; ++i) {
        int c = evList[i];
        double expP = plEventExpPlace[e][c];
        double low80 = plEventLow80[e][c];
        double high80 = plEventHigh80[e][c];
        double legExp = legEventExpPlace[e][c];
        if (expP <= 0.0) {
          expP = 1.0;
          double varP = 0.0;
          legExp = 1.0;
          for (int j : simPool) {
            if (j == c) continue;
            double pj = computePairwisePLProb(eventModels[e].theta[j], eventModels[e].sigma[j], eventModels[e].theta[c], eventModels[e].sigma[c], eventModels[e].kappa);
            expP += pj;
            varP += pj * (1.0 - pj);
            legExp += computeLegacyPairProb(eventModels[e].legacyS[j], eventModels[e].legacyS[c], 1.0);
          }
          double sdP = sqrt(varP);
          low80 = max(1.0, expP - 1.2816 * sdP);
          high80 = min(double(max(1, simPoolSize)), expP + 1.2816 * sdP);
        }
        if (i > 0) cout << ",";
        cout << "{\"cIdx\":" << c
             << ",\"rank\":" << (i + 1)
             << ",\"theta\":" << eventModels[e].theta[c]
             << ",\"sigma\":" << eventModels[e].sigma[c]
             << ",\"expPlace\":" << expP
             << ",\"low80\":" << low80
             << ",\"high80\":" << high80
             << ",\"ev\":" << eventModels[e].evidence[c]
             << ",\"legRank\":" << legEventRank[e][c]
             << ",\"legS\":" << eventModels[e].legacyS[c]
             << ",\"legExp\":" << legExp
             << "}";
      }
      cout << "]";
    }
    cout << "\n  }\n";
    cout << "}\n";
    return 0;
  }

  // ---------------------------------------------------------------------------
  // BACKTEST MODE
  // ---------------------------------------------------------------------------
  vector<int> targetEvents;
  vector<int> inTargetField(numC, 0);
  vector<int> targetField;
  for (int e = 0; e < numE; ++e) {
    if (events[e].isTrial) continue;
    auto it = targetEventRaces[e].find(targetTourneyIdx);
    if (it != targetEventRaces[e].end() && it->second.comps.size() >= 2) {
      targetEvents.push_back(e);
      for (int c : it->second.comps) {
        if (!inTargetField[c]) {
          inTargetField[c] = 1;
          targetField.push_back(c);
        }
      }
    }
  }

  int M = (int)targetField.size();
  int E = (int)targetEvents.size();
  int worstDropped = (targetTourneyIdx >= 0 && targetTourneyIdx < numT) ? tournaments[targetTourneyIdx].worstDropped : 0;

  vector<vector<double>> recencyPct(numE, vector<double>(numC, 0.5));
  for (int e : targetEvents) {
    vector<double> num(numC, 0.0), den(numC, 0.0);
    for (const auto& kv : eventTourneyRaces[e]) {
      const auto& r = kv.second;
      double weeks = max(0.0, double(tournaments[r.tIdx].daysBeforeRef - cutoffDays) / 7.0);
      double w = exp(-0.04 * weeks);
      for (size_t k = 0; k < r.comps.size(); ++k) {
        int c = r.comps[k];
        double pct = 1.0 - double(r.densePlaces[k]) / (r.fieldSize + 1.0);
        num[c] += w * pct;
        den[c] += w;
      }
    }
    for (int c : targetField) {
      if (den[c] > 0.0) recencyPct[e][c] = num[c] / den[c];
    }
  }

  SimOutput sim = runMonteCarlo(targetField, targetEvents, eventModels, worstDropped, 2500);

  vector<double> legTotalScore(M, 0.0);
  vector<double> baseTotalScore(M, 0.0);

  struct EventAcc {
    double plMAE = 0.0, legMAE = 0.0, baseMAE = 0.0;
    double plLL = 0.0, legLL = 0.0, baseLL = 0.0;
    double plBrier = 0.0, legBrier = 0.0, baseBrier = 0.0;
    int obsCount = 0;
    int pairCount = 0;
  };
  vector<EventAcc> evAccs(E);

  vector<double> plBinPred(10, 0.0), plBinAct(10, 0.0);
  vector<int> plBinCnt(10, 0);
  vector<double> legBinPred(10, 0.0), legBinAct(10, 0.0);
  vector<int> legBinCnt(10, 0);

  unordered_map<int, int> fieldPos;
  for (int i = 0; i < M; ++i) fieldPos[targetField[i]] = i;

  vector<vector<int>> actualEvPlaces(M, vector<int>(E, M + 1));

  for (int ei = 0; ei < E; ++ei) {
    int e = targetEvents[ei];
    const auto& race = targetEventRaces[e][targetTourneyIdx];

    vector<double> plExp(M, 1.0), legExp(M, 1.0), baseExp(M, 1.0);
    for (int i = 0; i < M; ++i) {
      int ci = targetField[i];
      for (int j = 0; j < M; ++j) {
        if (i == j) continue;
        int cj = targetField[j];
        plExp[i] += computePairwisePLProb(
            eventModels[e].theta[cj], eventModels[e].sigma[cj],
            eventModels[e].theta[ci], eventModels[e].sigma[ci],
            eventModels[e].kappa);
        // Expected place of ci = 1 + sum P(cj > ci)
        legExp[i] += computeLegacyPairProb(eventModels[e].legacyS[cj], eventModels[e].legacyS[ci], 1.0);
        baseExp[i] += sigmoid(3.5 * (recencyPct[e][cj] - recencyPct[e][ci]));
      }
      legTotalScore[i] += legExp[i];
      baseTotalScore[i] += baseExp[i];
    }

    for (size_t k = 0; k < race.comps.size(); ++k) {
      int c = race.comps[k];
      int actPlace = race.densePlaces[k];
      int i = fieldPos[c];
      actualEvPlaces[i][ei] = actPlace;
      evAccs[ei].plMAE += abs(plExp[i] - double(actPlace));
      evAccs[ei].legMAE += abs(legExp[i] - double(actPlace));
      evAccs[ei].baseMAE += abs(baseExp[i] - double(actPlace));
      evAccs[ei].obsCount++;
    }

    int nr = (int)race.comps.size();
    for (int a = 0; a < nr; ++a) {
      for (int b = a + 1; b < nr; ++b) {
        if (race.densePlaces[a] == race.densePlaces[b]) continue;
        int winner = race.densePlaces[a] < race.densePlaces[b] ? race.comps[a] : race.comps[b];
        int loser = race.densePlaces[a] < race.densePlaces[b] ? race.comps[b] : race.comps[a];

        double pPL = clampd(computePairwisePLProb(
            eventModels[e].theta[winner], eventModels[e].sigma[winner],
            eventModels[e].theta[loser], eventModels[e].sigma[loser],
            eventModels[e].kappa), 1e-5, 1.0 - 1e-5);
        double pLeg = clampd(computeLegacyPairProb(eventModels[e].legacyS[winner], eventModels[e].legacyS[loser], 1.0), 1e-5, 1.0 - 1e-5);
        double pBase = clampd(sigmoid(3.5 * (recencyPct[e][winner] - recencyPct[e][loser])), 1e-5, 1.0 - 1e-5);

        evAccs[ei].plLL += -log(pPL);
        evAccs[ei].legLL += -log(pLeg);
        evAccs[ei].baseLL += -log(pBase);
        evAccs[ei].plBrier += (1.0 - pPL) * (1.0 - pPL);
        evAccs[ei].legBrier += (1.0 - pLeg) * (1.0 - pLeg);
        evAccs[ei].baseBrier += (1.0 - pBase) * (1.0 - pBase);
        evAccs[ei].pairCount++;

        int b1 = min(9, max(0, (int)floor(pPL * 10.0)));
        plBinPred[b1] += pPL;
        plBinAct[b1] += 1.0;
        plBinCnt[b1]++;
        double qPL = 1.0 - pPL;
        int b2 = min(9, max(0, (int)floor(qPL * 10.0)));
        plBinPred[b2] += qPL;
        plBinAct[b2] += 0.0;
        plBinCnt[b2]++;

        int lb1 = min(9, max(0, (int)floor(pLeg * 10.0)));
        legBinPred[lb1] += pLeg;
        legBinAct[lb1] += 1.0;
        legBinCnt[lb1]++;
        double qLeg = 1.0 - pLeg;
        int lb2 = min(9, max(0, (int)floor(qLeg * 10.0)));
        legBinPred[lb2] += qLeg;
        legBinAct[lb2] += 0.0;
        legBinCnt[lb2]++;
      }
    }
  }

  vector<double> actualTotal(M, 0.0);
  for (int i = 0; i < M; ++i) {
    if (worstDropped > 0 && worstDropped < E) {
      vector<int> sorted = actualEvPlaces[i];
      sort(sorted.begin(), sorted.end());
      for (int ei = 0; ei < E - worstDropped; ++ei) actualTotal[i] += sorted[ei];
    } else {
      for (int ei = 0; ei < E; ++ei) actualTotal[i] += actualEvPlaces[i][ei];
    }
    if (worstDropped > 0 && worstDropped < E) {
      double scale = double(E - worstDropped) / double(E);
      legTotalScore[i] *= scale;
      baseTotalScore[i] *= scale;
    }
  }

  auto rankFromScores = [&](const vector<double>& sc) {
    vector<int> ord(M);
    iota(ord.begin(), ord.end(), 0);
    sort(ord.begin(), ord.end(), [&](int a, int b) { return sc[a] < sc[b]; });
    vector<int> r(M);
    for (int i = 0; i < M; ++i) r[ord[i]] = i + 1;
    return r;
  };

  vector<int> actualRanks = rankFromScores(actualTotal);
  vector<int> plRanks = rankFromScores(sim.expectedScore);
  vector<int> legRanks = rankFromScores(legTotalScore);
  vector<int> baseRanks = rankFromScores(baseTotalScore);

  double plScoreMAE = 0.0, legScoreMAE = 0.0, baseScoreMAE = 0.0;
  int ci80Hits = 0;
  int plTop5 = 0, legTop5 = 0, baseTop5 = 0;
  int plTop10 = 0, legTop10 = 0, baseTop10 = 0;
  int obsInTrainTeams = 0;

  for (int i = 0; i < M; ++i) {
    if (trainTourneySeen[targetField[i]] > 0) obsInTrainTeams++;
    plScoreMAE += abs(sim.expectedScore[i] - actualTotal[i]);
    legScoreMAE += abs(legTotalScore[i] - actualTotal[i]);
    baseScoreMAE += abs(baseTotalScore[i] - actualTotal[i]);
    if (actualTotal[i] >= sim.low80[i] - 1e-6 && actualTotal[i] <= sim.high80[i] + 1e-6) {
      ci80Hits++;
    }
    if (actualRanks[i] <= 5) {
      if (plRanks[i] <= 5) plTop5++;
      if (legRanks[i] <= 5) legTop5++;
      if (baseRanks[i] <= 5) baseTop5++;
    }
    if (actualRanks[i] <= 10) {
      if (plRanks[i] <= 10) plTop10++;
      if (legRanks[i] <= 10) legTop10++;
      if (baseRanks[i] <= 10) baseTop10++;
    }
  }

  int totObs = 0, totPairs = 0;
  double sumPlEvMAE = 0, sumLegEvMAE = 0, sumBaseEvMAE = 0;
  double sumPlLL = 0, sumLegLL = 0, sumBaseLL = 0;
  double sumPlBr = 0, sumLegBr = 0, sumBaseBr = 0;
  for (int ei = 0; ei < E; ++ei) {
    totObs += evAccs[ei].obsCount;
    totPairs += evAccs[ei].pairCount;
    sumPlEvMAE += evAccs[ei].plMAE;
    sumLegEvMAE += evAccs[ei].legMAE;
    sumBaseEvMAE += evAccs[ei].baseMAE;
    sumPlLL += evAccs[ei].plLL;
    sumLegLL += evAccs[ei].legLL;
    sumBaseLL += evAccs[ei].baseLL;
    sumPlBr += evAccs[ei].plBrier;
    sumLegBr += evAccs[ei].legBrier;
    sumBaseBr += evAccs[ei].baseBrier;
  }

  auto emitModelMetrics = [&](const string& name, double evMAE, double scMAE, double rho, double tau,
                              double ll, double br, int t5, int t10, double ciCov,
                              const vector<double>& bp, const vector<double>& ba, const vector<int>& bc) {
    cout << "    {\"modelName\":";
    jsonEscape(name, cout);
    cout << ",\"eventMAE\":" << evMAE
         << ",\"overallScoreMAE\":" << scMAE
         << ",\"spearmanRho\":" << rho
         << ",\"kendallTau\":" << tau
         << ",\"pairwiseLogLoss\":" << ll
         << ",\"pairwiseBrier\":" << br
         << ",\"top5Accuracy\":" << (M >= 5 ? double(t5) / min(5, M) : 1.0)
         << ",\"top10Accuracy\":" << (M >= 10 ? double(t10) / min(10, M) : 1.0)
         << ",\"ci80Coverage\":" << ciCov
         << ",\"calibrationBins\":[";
    for (int b = 0; b < 10; ++b) {
      if (b > 0) cout << ",";
      double pMean = bc[b] > 0 ? bp[b] / bc[b] : (b + 0.5) / 10.0;
      double aMean = bc[b] > 0 ? ba[b] / bc[b] : (b + 0.5) / 10.0;
      cout << "{\"binCenter\":" << ((b + 0.5) / 10.0)
           << ",\"predictedProb\":" << pMean
           << ",\"actualRate\":" << aMean
           << ",\"count\":" << bc[b] << "}";
    }
    cout << "]}";
  };

  vector<double> emptyBins(10, 0.0);
  vector<int> emptyCnt(10, 0);

  cout << fixed << setprecision(4);
  cout << "{\n";
  cout << "  \"fieldSize\": " << M << ",\n";
  cout << "  \"officialEvents\": " << E << ",\n";
  cout << "  \"observedTeamsInTraining\": " << obsInTrainTeams << ",\n";
  cout << "  \"unseenTeamsInTarget\": " << (M - obsInTrainTeams) << ",\n";
  cout << "  \"metrics\": {\n";
  cout << "    \"plackettLuce\": ";
  emitModelMetrics(
      "Bayesian Plackett-Luce (C++)",
      totObs > 0 ? sumPlEvMAE / totObs : 0.0,
      M > 0 ? plScoreMAE / M : 0.0,
      spearmanCorr(sim.expectedScore, actualTotal),
      kendallTau(sim.expectedScore, actualTotal),
      totPairs > 0 ? sumPlLL / totPairs : 0.0,
      totPairs > 0 ? sumPlBr / totPairs : 0.0,
      plTop5, plTop10,
      M > 0 ? double(ci80Hits) / M : 0.0,
      plBinPred, plBinAct, plBinCnt);
  cout << ",\n    \"legacy\": ";
  emitModelMetrics(
      "Legacy Spreadsheet Formula",
      totObs > 0 ? sumLegEvMAE / totObs : 0.0,
      M > 0 ? legScoreMAE / M : 0.0,
      spearmanCorr(legTotalScore, actualTotal),
      kendallTau(legTotalScore, actualTotal),
      totPairs > 0 ? sumLegLL / totPairs : 0.0,
      totPairs > 0 ? sumLegBr / totPairs : 0.0,
      legTop5, legTop10,
      0.0,
      legBinPred, legBinAct, legBinCnt);
  cout << ",\n    \"recencyBaseline\": ";
  emitModelMetrics(
      "Recency Percentile Baseline",
      totObs > 0 ? sumBaseEvMAE / totObs : 0.0,
      M > 0 ? baseScoreMAE / M : 0.0,
      spearmanCorr(baseTotalScore, actualTotal),
      kendallTau(baseTotalScore, actualTotal),
      totPairs > 0 ? sumBaseLL / totPairs : 0.0,
      totPairs > 0 ? sumBaseBr / totPairs : 0.0,
      baseTop5, baseTop10,
      0.0,
      emptyBins, emptyBins, emptyCnt);
  cout << "\n  },\n";

  vector<int> actOrd(M);
  iota(actOrd.begin(), actOrd.end(), 0);
  sort(actOrd.begin(), actOrd.end(), [&](int a, int b) { return actualRanks[a] < actualRanks[b]; });

  cout << "  \"teams\": [\n";
  for (int k = 0; k < M; ++k) {
    int i = actOrd[k];
    int c = targetField[i];
    double sSig = 0.0;
    for (int e : targetEvents) sSig += eventModels[e].sigma[c];
    bool hit = (actualTotal[i] >= sim.low80[i] - 1e-6 && actualTotal[i] <= sim.high80[i] + 1e-6);
    if (k > 0) cout << ",\n";
    cout << "    {\"cIdx\":" << c
         << ",\"actualRank\":" << actualRanks[i]
         << ",\"actualScore\":" << actualTotal[i]
         << ",\"plPredRank\":" << plRanks[i]
         << ",\"plExpectedScore\":" << sim.expectedScore[i]
         << ",\"plScoreLow80\":" << sim.low80[i]
         << ",\"plScoreHigh80\":" << sim.high80[i]
         << ",\"in80CI\":" << (hit ? "true" : "false")
         << ",\"plWinProb\":" << sim.winProb[i]
         << ",\"plTop10Prob\":" << sim.top10Prob[i]
         << ",\"legacyPredRank\":" << legRanks[i]
         << ",\"legacyExpectedScore\":" << legTotalScore[i]
         << ",\"baselinePredRank\":" << baseRanks[i]
         << ",\"priorTournaments\":" << trainTourneySeen[c]
         << ",\"meanSigma\":" << (sSig / max(1, E))
         << "}";
  }
  cout << "\n  ],\n";

  cout << "  \"eventMetrics\": [\n";
  for (int ei = 0; ei < E; ++ei) {
    if (ei > 0) cout << ",\n";
    int oc = max(1, evAccs[ei].obsCount);
    int pc = max(1, evAccs[ei].pairCount);
    cout << "    {\"eIdx\":" << targetEvents[ei]
         << ",\"plMAE\":" << (evAccs[ei].plMAE / oc)
         << ",\"legacyMAE\":" << (evAccs[ei].legMAE / oc)
         << ",\"baselineMAE\":" << (evAccs[ei].baseMAE / oc)
         << ",\"plLogLoss\":" << (evAccs[ei].plLL / pc)
         << ",\"legacyLogLoss\":" << (evAccs[ei].legLL / pc)
         << ",\"pairsEvaluated\":" << evAccs[ei].pairCount
         << "}";
  }
  cout << "\n  ]\n";
  cout << "}\n";
  return 0;
}
