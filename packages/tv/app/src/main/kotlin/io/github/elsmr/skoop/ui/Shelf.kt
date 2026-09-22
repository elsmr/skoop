package io.github.elsmr.skoop.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import io.github.elsmr.skoop.net.LibraryRow

// A row of the home: its heading and the cards. The heading grows and brightens
// while the remote is in the row, the way the Android TV home marks the row it is on.
data class Shelf(val title: String, val items: List<LibraryRow>, val resume: Boolean = false)

// Where a focused row's heading comes to rest, measured from the top of the
// page, and the block above each card the vertical scroll has to account for.
// The anchor leaves the row above showing the lower half of its cards.
private val Anchor = 124.dp
private val HeadingBlock = 36.dp
private val RowPad = 10.dp
private val ShelfGap = 20.dp

// The scroll a focused card asks for: flush with the left margin, so the cards
// before it slip into the margin and stay a sliver visible; and its row's heading
// at the anchor. Default bring-into-view would only nudge the card just inside
// the edge, and an animateScrollToItem on focus fights it for the same frame.
private fun pin(to: Float) =
  object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - to
  }

// The home's one scrolling surface. The nav is its first item, so it rides away
// with the rows and is back whenever the top is, and so the remote's UP and DOWN
// find everything by where it sits: a list is a focus group whose bounds are
// what the focus search sees, and a nav floating over it would be inside them.
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeColumn(modifier: Modifier = Modifier, content: LazyListScope.() -> Unit) {
  val density = LocalDensity.current
  val column = remember { pin(with(density) { (Anchor + HeadingBlock + RowPad).toPx() }) }
  CompositionLocalProvider(LocalBringIntoViewSpec provides column) {
    LazyColumn(
      contentPadding = PaddingValues(bottom = 400.dp),
      verticalArrangement = Arrangement.spacedBy(ShelfGap),
      modifier = modifier.fillMaxSize(),
      content = content,
    )
  }
}

// Rows keyed by page as well as title, so a page change replaces them — and fades — rather
// than swapping the cards under a heading that stayed. `landing` takes the remote at launch.
fun LazyListScope.shelves(
  shelves: List<Shelf>,
  kind: String,
  landing: FocusRequester?,
  card: @Composable (LibraryRow, Shelf, Modifier) -> Unit,
) {
  shelves.forEachIndexed { i, s ->
    item(key = "$kind/${s.title}") { ShelfRow(s, Modifier.animateItem(), landing.takeIf { i == 0 }, card) }
  }
}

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
  card: @Composable (LibraryRow, Shelf, Modifier) -> Unit,
) {
  val density = LocalDensity.current
  val spec = remember { pin(with(density) { PageX.toPx() }) }
  var active by remember { mutableStateOf(false) }
  var at by rememberSaveable { mutableIntStateOf(0) }
  val keep = remember { FocusRequester() }
  val grow by animateFloatAsState(if (active) 1.2f else 1f, label = "heading")
  val tone by animateColorAsState(if (active) Palette.foreground else Palette.mutedForeground, label = "tone")
  Column(modifier.onFocusChanged { active = it.hasFocus }) {
    Text(
      s.title,
      style = MaterialTheme.typography.titleLarge,
      color = tone,
      modifier =
        Modifier.padding(start = PageX).height(HeadingBlock - 8.dp).graphicsLayer {
          scaleX = grow
          scaleY = grow
          transformOrigin = TransformOrigin(0f, 0.5f)
        },
    )
    Spacer(Modifier.height(8.dp))
    CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
      LazyRow(
        // The vertical padding is room for the focused card's growth and ring, which the
        // row clips otherwise; the end padding lets the last card come to the margin too.
        contentPadding =
          PaddingValues(
            start = PageX,
            end = LocalConfiguration.current.screenWidthDp.dp - PageX - CardWidth,
            top = RowPad,
            bottom = RowPad,
          ),
        horizontalArrangement = Arrangement.spacedBy(CardGap),
        modifier =
          Modifier.fillMaxWidth()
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
