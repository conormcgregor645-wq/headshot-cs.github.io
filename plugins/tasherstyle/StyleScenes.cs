using System;
using System.Drawing;
using CounterStrikeSharp.API.Modules.Utils;

namespace TasherStyle;
public partial class TasherStyle
{
    // Interpolate precomputed beam tracks directly into the existing Fx pool.
    private sealed record StyleTrack(int Count, int Steps, float Duration, short[] Samples);
    private bool TryStyleScene(string kind, float x, float y, float z, Vector? from)
    {
        if (!S3Tracks.TryGetValue(kind, out var track)) return false;
        float dx = x - (from?.X ?? x), dy = y - (from?.Y ?? y);
        float d = MathF.Sqrt(dx * dx + dy * dy);
        float fx = d > .01f ? dx / d : 1f, fy = d > .01f ? dy / d : 0f;
        // Snapshot the viewer direction now. Don't retain a pawn or a native Vector across ticks.
        int stride = track.Count * 10;
        var data = track.Samples;
        Fx(track.Count, track.Duration, (t, i) =>
        {
            float f = Math.Clamp(t, 0f, 1f) * track.Steps;
            int j = Math.Min((int)f, track.Steps - 1);
            int k = j * stride + 10 * i;
            float a = f - j;
            float Sample(int n) => data[k + n] + a * (data[k + n + stride] - data[k + n]);
            float width = Sample(6) / 32f;
            if (width < .01f) return null;
            float u = Sample(0) / 32f, v = Sample(1) / 32f;
            float u2 = Sample(3) / 32f, v2 = Sample(4) / 32f;
            var c = Color.FromArgb((int)Sample(7), (int)Sample(8), (int)Sample(9));
            return new Seg(x + fy*u + fx*v, y - fx*u + fy*v, z + Sample(2)/32f,
                           x + fy*u2 + fx*v2, y - fx*u2 + fy*v2, z + Sample(5)/32f, c, width);
        });
        return true;
    }
}
