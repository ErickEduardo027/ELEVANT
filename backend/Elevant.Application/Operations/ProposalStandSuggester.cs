using System.Text.RegularExpressions;
using Elevant.Domain.Enumerations;

namespace Elevant.Application.Operations;

/// <summary>Where the suggested stand of a proposed arrival comes from (CN-28).</summary>
public static class StandSuggestionSources
{
    /// <summary>«puerta del aeropuerto»: the gate the provider announced is a stand of the station, free for the flight.</summary>
    public const string Gate = "Gate";

    /// <summary>«sugerida»: a free stand of the announced terminal that fits the aircraft.</summary>
    public const string Free = "Free";
}

/// <summary>An active stand of an active terminal of the station.</summary>
public sealed record StandOption(long Id, Guid PublicId, string Code, string? TerminalCode, AircraftSizeCategory? MaxAircraftSize);

/// <summary>
/// A stand another flight holds, with the planned window of that flight; a missing bound means it holds the stand at any
/// time (it fails closed, as <c>StandAvailability.Occupying</c>).
/// </summary>
public sealed record HeldStand(long StandId, string Code, AircraftSizeCategory? AircraftSize, DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt);

/// <summary>
/// An arrival to place: its key, the gate and terminal the provider announced, its aircraft size and its window.
/// <paramref name="Priority"/> marks a demo flight (ADR-0041), whose gate is the stand OCC chose when it fired it and
/// which keeps it before any other arrival claims it (17 December 2026).
/// </summary>
public sealed record StandRequest(string Key, string? Gate, string? Terminal, AircraftSizeCategory? AircraftSize,
    DateTimeOffset StartsAt, DateTimeOffset EndsAt, bool Priority = false);

/// <summary>
/// A stand a ramp agent covers during a window (an active position coverage, ADR-0030). Only a hint for the free
/// suggestion: the import and the assignment still judge the agent in full.
/// </summary>
public sealed record CoveredStand(long StandId, DateTimeOffset StartsAt, DateTimeOffset EndsAt);

/// <summary>The suggested stand and its source (<see cref="StandSuggestionSources"/>).</summary>
public sealed record StandSuggestion(Guid StandId, string Source);

/// <summary>
/// The stand OCC finds preselected when it imports a proposed arrival (CN-28). Pure; nothing is assigned until OCC
/// imports, and the import checks the stand again. Three passes over the arrivals (17 December 2026), each in the order
/// of their windows:
/// <list type="number">
/// <item>Demo flights (<see cref="StandRequest.Priority"/>): their gate is the stand OCC chose when it fired them, eligible
/// and covered by an agent then; they take it («puerta del aeropuerto») when it is free for the flight, before any real
/// arrival can.</item>
/// <item>«puerta del aeropuerto»: the announced gate names a stand of the station by its normalized code
/// (<see cref="StandCodes.Normalize"/>, ADR-0041): «B20» and «B020» are B20, and a bare number with the terminal's letter
/// («20» in terminal B) is tried as B20 first and as «20» after. Only when that stand is free for the flight.</item>
/// <item>«sugerida»: every arrival still without a stand takes a stand of the announced terminal (any stand when none
/// was announced; none when the terminal is not one of the station's) that is free for the flight's window: no other
/// flight holds it, the combined-stand rules allow it (<see cref="StandConstraintPolicy"/>, ADR-0030) and its size fits
/// the aircraft. A stand an agent covers for the whole window (<see cref="CoveredStand"/>) comes first, then the one
/// whose size limit matches the aircraft's, so a narrow-body does not take a wide-body stand, then the natural order of
/// the codes (A2 before A10).</item>
/// </list>
/// Each suggestion holds its stand for every arrival placed after it, in its pass or a later one, so two overlapping
/// arrivals are never suggested the same stand, and an arrival without a gate never takes the gate a demo flight or a
/// real arrival announced for an overlapping window.
/// </summary>
public static partial class ProposalStandSuggester
{
    public static IReadOnlyDictionary<string, StandSuggestion> Suggest(IReadOnlyList<StandOption> stands,
        IReadOnlyList<HeldStand> held, IReadOnlyList<StandRule> rules, IReadOnlyList<StandRequest> requests) =>
        Suggest(stands, held, rules, requests, []);

    public static IReadOnlyDictionary<string, StandSuggestion> Suggest(IReadOnlyList<StandOption> stands,
        IReadOnlyList<HeldStand> held, IReadOnlyList<StandRule> rules, IReadOnlyList<StandRequest> requests,
        IReadOnlyList<CoveredStand> covered)
    {
        ArgumentNullException.ThrowIfNull(stands);
        ArgumentNullException.ThrowIfNull(held);
        ArgumentNullException.ThrowIfNull(rules);
        ArgumentNullException.ThrowIfNull(requests);
        ArgumentNullException.ThrowIfNull(covered);
        var result = new Dictionary<string, StandSuggestion>(StringComparer.Ordinal);
        if (stands.Count == 0) return result;
        var byCode = stands.GroupBy(stand => StandCodes.Normalize(stand.Code), StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.OrderBy(stand => stand.Id).First(), StringComparer.Ordinal);
        var ordered = stands.OrderBy(stand => stand, NaturalOrder.Instance).ToArray();
        var coverage = Merge(covered);
        var holding = held.ToList();
        var timeOrder = requests.OrderBy(item => item.StartsAt).ThenBy(item => item.Key, StringComparer.Ordinal).ToArray();

        Func<StandOption, bool> FitsFor(StandRequest request)
        {
            var occupied = holding.Where(item => Overlaps(item, request))
                .Select(item => new OccupiedStand(item.StandId, item.Code, item.AircraftSize)).ToArray();
            return stand =>
                occupied.All(item => item.StandId != stand.Id) &&
                StandConstraintPolicy.Evaluate(new StandPlacement(stand.Id, stand.Code, stand.MaxAircraftSize,
                    request.AircraftSize), occupied, rules).Count == 0;
        }

        void Place(StandRequest request, StandOption stand, string source)
        {
            result[request.Key] = new StandSuggestion(stand.PublicId, source);
            holding.Add(new HeldStand(stand.Id, stand.Code, request.AircraftSize, request.StartsAt, request.EndsAt));
        }

        void ByGate(Func<StandRequest, bool> which)
        {
            foreach (var request in timeOrder.Where(which))
            {
                if (result.ContainsKey(request.Key)) continue;
                var gate = GateCodes(request.Gate, request.Terminal)
                    .Select(code => byCode.GetValueOrDefault(code)).FirstOrDefault(stand => stand is not null);
                if (gate is not null && FitsFor(request)(gate)) Place(request, gate, StandSuggestionSources.Gate);
            }
        }

        // 1. The demo flights' stands; 2. the gates the provider announced.
        ByGate(request => request.Priority);
        ByGate(request => !request.Priority);

        // 3. A free stand for every arrival still without one.
        foreach (var request in timeOrder)
        {
            if (result.ContainsKey(request.Key)) continue;
            var fits = FitsFor(request);
            var terminal = TerminalCode(request.Terminal);
            var pool = terminal is null
                ? ordered
                : ordered.Where(stand => TerminalCode(stand.TerminalCode) == terminal).ToArray();
            var chosen = pool.Where(fits)
                .OrderBy(stand => Covers(coverage, stand.Id, request) ? 0 : 1)
                .ThenBy(stand => request.AircraftSize is { } size && stand.MaxAircraftSize == size ? 0 : 1)
                .FirstOrDefault();
            if (chosen is not null) Place(request, chosen, StandSuggestionSources.Free);
        }
        return result;
    }

    /// <summary>
    /// The stand codes a gate may name, most specific first: a bare number («20», «9A») with the terminal's letters is
    /// the terminal's stand («B20») first and the bare code after; any other gate is its own normalized code.
    /// </summary>
    public static IReadOnlyList<string> GateCodes(string? gate, string? terminal)
    {
        var code = StandCodes.Normalize(gate);
        if (code.Length == 0) return [];
        var letters = TerminalCode(terminal);
        if (letters is not null && letters.All(char.IsAsciiLetterUpper) && BareNumber().IsMatch(code))
            return [StandCodes.Normalize(letters + code), code];
        return [code];
    }

    /// <summary>A terminal as the provider or the station writes it: «B», «Terminal B» and «t-b» are B; null when blank.</summary>
    public static string? TerminalCode(string? terminal)
    {
        var text = AircraftModelMatcher.Normalize(terminal);
        if (text.StartsWith("TERMINAL", StringComparison.Ordinal)) text = text["TERMINAL".Length..];
        return text.Length == 0 ? null : text;
    }

    /// <summary>The coverage windows of each stand, the overlapping and contiguous ones joined into one.</summary>
    private static Dictionary<long, List<(DateTimeOffset StartsAt, DateTimeOffset EndsAt)>> Merge(
        IReadOnlyList<CoveredStand> covered)
    {
        var result = new Dictionary<long, List<(DateTimeOffset StartsAt, DateTimeOffset EndsAt)>>();
        foreach (var stand in covered.Where(item => item.StartsAt < item.EndsAt).GroupBy(item => item.StandId))
        {
            var windows = new List<(DateTimeOffset StartsAt, DateTimeOffset EndsAt)>();
            foreach (var item in stand.OrderBy(item => item.StartsAt))
            {
                if (windows.Count > 0 && item.StartsAt <= windows[^1].EndsAt)
                {
                    if (item.EndsAt > windows[^1].EndsAt) windows[^1] = (windows[^1].StartsAt, item.EndsAt);
                }
                else
                {
                    windows.Add((item.StartsAt, item.EndsAt));
                }
            }
            result[stand.Key] = windows;
        }
        return result;
    }

    /// <summary>Whether an agent covers the stand for the whole window of the request.</summary>
    private static bool Covers(Dictionary<long, List<(DateTimeOffset StartsAt, DateTimeOffset EndsAt)>> coverage,
        long standId, StandRequest request) =>
        coverage.TryGetValue(standId, out var windows) &&
        windows.Any(window => window.StartsAt <= request.StartsAt && request.EndsAt <= window.EndsAt);

    private static bool Overlaps(HeldStand held, StandRequest request) =>
        held.StartsAt is not { } start || held.EndsAt is not { } end ||
        (start < request.EndsAt && request.StartsAt < end);

    [GeneratedRegex("^[0-9]+[A-Z]?$")]
    private static partial Regex BareNumber();

    /// <summary>Stand codes in natural order: letters, then the number as a number, then the rest («A2» before «A10»).</summary>
    private sealed partial class NaturalOrder : IComparer<StandOption>
    {
        public static NaturalOrder Instance { get; } = new();

        public int Compare(StandOption? left, StandOption? right)
        {
            if (ReferenceEquals(left, right)) return 0;
            if (left is null) return -1;
            if (right is null) return 1;
            var (leftPrefix, leftNumber, leftRest) = Parts(StandCodes.Normalize(left.Code));
            var (rightPrefix, rightNumber, rightRest) = Parts(StandCodes.Normalize(right.Code));
            var order = string.CompareOrdinal(leftPrefix, rightPrefix);
            if (order == 0) order = leftNumber.CompareTo(rightNumber);
            if (order == 0) order = string.CompareOrdinal(leftRest, rightRest);
            return order != 0 ? order : left.Id.CompareTo(right.Id);
        }

        private static (string Prefix, long Number, string Suffix) Parts(string code)
        {
            var match = Shape().Match(code);
            return match.Success && long.TryParse(match.Groups[2].Value, out var number)
                ? (match.Groups[1].Value, number, match.Groups[3].Value)
                : (code, -1, string.Empty);
        }

        [GeneratedRegex("^([A-Z]*)([0-9]{1,9})(.*)$")]
        private static partial Regex Shape();
    }
}
