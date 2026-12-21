package io.github.elsmr.skoop.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import io.github.elsmr.skoop.net.title
import io.github.elsmr.skoop.wire.LibraryRow
import kotlinx.coroutines.delay

// A row of the home: its heading and the cards. The heading grows and brightens
// while the remote is in the row, the way the Android TV home marks the row it is on.
data class Shelf(val title: String, val items: List<LibraryRow>, val resume: Boolean = false)

// Where a focused row's heading comes to rest, measured from the top of the
// page, and the block above each card the vertical scroll has to account for.
// The anchor, with `Rise`, leaves the row above showing a fifth of its cards; it is also
// where the first row sits under the nav, so landing on it scrolls nothing.
private val FirstRowGap = 16.dp
private val Anchor = PageY * 2 + BarHeight + FirstRowGap
private val HeadingBlock = 32.dp
// Room above the cards for the grown card and its ring, which the row clips otherwise.
private val RowPad = 10.dp
// A page change happens with the remote in the nav and the page at its top, where the first
// two rows' cards and the top of the third's are on screen; the rest are composed once the
// change has settled, so the frame that composes the page is not also paying for cards nobody sees.
private const val AboveFold = 3
// A row the remote is not in hangs its heading this far down, nearer its own cards.
private val HeadingDrop = 8.dp
// The rows around the one the remote is in are drawn apart from it: the ones above ride up
// this far, and each row past the next one below closes up the caption slot it has no caption
// for, so the row after next shows its heading and a strip of its cards. Drawn, not laid out,
// so the pins, the anchor and focus search all work from the layout as it was.
private val Rise = 16.dp
private val Tuck = 46.dp
val ShelfGap = 12.dp
// The heading follows the card by a beat, so the eye lands on the card first.
private const val HeadingLag = 40L

// The scroll a focused card asks for: its grown edge on the left margin, so the cards
// before it slip into the margin and stay a sliver visible; and its row's heading
// at the anchor. Default bring-into-view would only nudge the card just inside
// the edge, and an animateScrollToItem on focus fights it for the same frame.
// A card asks for its unscaled slot (TitleCard), so `to` is where that slot lands.
private fun pin(to: Float) =
  object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - to
  }

// The home's one scrolling surface. The nav is its first item, so it rides away
// with the rows and is back whenever the top is, and so the remote's UP and DOWN
// find everything by where it sits: a list is a focus group whose bounds are
// what the focus search sees, and a nav floating over it would be inside them.
// `pin` off leaves plain bring-into-view, for a page that is one item sized to the screen.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeColumn(
  modifier: Modifier = Modifier,
  gap: Dp = ShelfGap,
  pin: Boolean = true,
  content: LazyListScope.() -> Unit,
) {
  val density = LocalDensity.current
  val column =
    remember(pin) {
      if (pin) pin(with(density) { (Anchor + HeadingBlock + RowPad).toPx() }) else object : BringIntoViewSpec {}
    }
  CompositionLocalProvider(LocalBringIntoViewSpec provides column) {
    LazyColumn(
      contentPadding = PaddingValues(bottom = 400.dp),
      verticalArrangement = Arrangement.spacedBy(gap),
      modifier = modifier.fillMaxSize(),
      content = content,
    )
  }
}

// Rows keyed by page as well as title, so a page change replaces them rather than swapping
// the cards under a heading that stayed. The page fades as one (`paged`); an item's own fade-in
// is an offscreen layer clipped to its bounds, and a shelf draws its heading above them.
// `landing` takes the remote at launch and on the way back from a title: it sits on the row
// keyed `last`, or the first row.
fun LazyListScope.shelves(
  shelves: List<Shelf>,
  kind: String,
  landing: FocusRequester?,
  last: String?,
  onLast: (String) -> Unit,
  modifier: Modifier,
  settling: Boolean,
  inRows: Boolean,
  card: @Composable (LibraryRow, Shelf, Modifier) -> Unit,
) {
  val lands = shelves.indexOfFirst { "$kind/${it.title}" == last }.coerceAtLeast(0)
  // The rows open around the one the remote is in, or the first while it is up in the nav.
  val at = if (inRows) lands else 0
  shelves.forEachIndexed { i, s ->
    val key = "$kind/${s.title}"
    item(key = key) {
      ShelfRow(
        s,
        modifier
          .animateItem(fadeInSpec = null)
          .then(if (i == 0) Modifier.padding(top = FirstRowGap) else Modifier)
          .onFocusChanged { if (it.hasFocus) onLast(key) },
        landing.takeIf { i == lands },
        cards = !settling || i < AboveFold,
        place = i - at,
        card,
      )
    }
  }
}

// A focused card grows past its slot; the row sits `Growth` in from the margin so the
// grown card, the first one too, lines up with the heading, and slides back out to the
// margin while the remote is elsewhere, where every card is at rest.
// Each row remembers its card: coming back from another row or the nav lands on
// it, and on the first card before there is one, where the row is scrolled to anyway.
// Not focusRestorer: it forgets once the column has disposed the row (its memory is
// cleared on detach, before the item's state is saved). The index in saveable state
// survives that, as the row's scroll position does.
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ShelfRow(
  s: Shelf,
  modifier: Modifier,
  landing: FocusRequester?,
  cards: Boolean,
  place: Int,
  card: @Composable (LibraryRow, Shelf, Modifier) -> Unit,
) {
  val density = LocalDensity.current
  val spec = remember { pin(with(density) { (PageX + Growth).toPx() }) }
  var active by remember { mutableStateOf(false) }
  // The heading's own `active`, a beat behind; a spring has no delay of its own.
  var headed by remember { mutableStateOf(false) }
  LaunchedEffect(active) {
    delay(HeadingLag)
    headed = active
  }
  var at by rememberSaveable { mutableIntStateOf(0) }
  val keep = remember { FocusRequester() }
  val grow by animateFloatAsState(if (headed) 1.35f else 1f, label = "heading")
  val shift by animateDpAsState(if (place < 0) -Rise else -Tuck * (place - 1).coerceAtLeast(0), label = "shift")
  val drop by animateDpAsState(if (headed) 0.dp else HeadingDrop, label = "drop")
  val inset by animateDpAsState(if (active) 0.dp else Growth, label = "inset")
  val tone by animateColorAsState(if (headed) Palette.foreground else Palette.mutedForeground, label = "tone")
  Column(
    modifier
      .onFocusChanged { active = it.hasFocus }
      .drawWithContent { translate(top = shift.toPx()) { this@drawWithContent.drawContent() } },
  ) {
    Text(
      s.title,
      style = MaterialTheme.typography.titleLarge,
      color = tone,
      modifier =
        Modifier.padding(start = PageX).height(HeadingBlock - 4.dp).graphicsLayer {
          scaleX = grow
          scaleY = grow
          translationY = drop.toPx()
          transformOrigin = TransformOrigin(0f, 0.5f)
        },
    )
    Spacer(Modifier.height(4.dp))
    val screen = LocalConfiguration.current.screenWidthDp.dp
    if (!cards) Spacer(Modifier.height(RowPad + CardHeight))
    else
      CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
        LazyRow(
          // The end padding lets the last card come to the margin too. The row runs `Growth`
          // past the right edge, so sliding it out to the margin never bares that edge.
          contentPadding =
            PaddingValues(
              start = PageX + Growth,
              end = screen - PageX - CardWidth,
              top = RowPad,
            ),
          horizontalArrangement = Arrangement.spacedBy(CardGap),
          modifier =
            Modifier.wrapContentWidth(Alignment.Start, unbounded = true)
              .width(screen + Growth)
              .graphicsLayer { translationX = -inset.toPx() }
              .then(if (landing != null) Modifier.focusRequester(landing) else Modifier)
              .focusProperties { onEnter = { keep.requestFocus() } },
        ) {
          val kept = at.coerceIn(0, s.items.lastIndex)
          items(s.items.size, key = { s.items[it].imdbId }) { i ->
            card(
              s.items[i],
              s,
              Modifier.onFocusChanged { if (it.hasFocus) at = i }
                .then(if (i == kept) Modifier.focusRequester(keep) else Modifier),
            )
          }
        }
      }
  }
}
