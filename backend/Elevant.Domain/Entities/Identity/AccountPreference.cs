namespace Elevant.Domain.Entities.Identity;

/// <summary>
/// A personal preference of one account (10 December 2026, ADR-0043): one row per account and key, holding the
/// preference as a canonical JSON document (today only <c>occ-map-layers</c>, the layers of the OCC maps: per screen
/// and a general set for every screen). It is interface state of its owner: nobody else reads or writes it, it is
/// never audited and it carries no history; each save replaces the document under the row's version.
/// </summary>
public sealed class AccountPreference : AuditableEntity
{
    /// <summary>The internal key of the owning account (<c>iam.accounts</c>).</summary>
    public long AccountId { get; set; }

    /// <summary>What the document holds, such as <c>occ-map-layers</c>; one row per account and key.</summary>
    public string PreferenceKey { get; set; } = string.Empty;

    /// <summary>The shape of <see cref="DocumentJson"/>, from 1.</summary>
    public short SchemaVersion { get; set; }

    /// <summary>The canonical JSON of the preference (keys in ordinal order, empty scopes left out).</summary>
    public string DocumentJson { get; set; } = string.Empty;
}
