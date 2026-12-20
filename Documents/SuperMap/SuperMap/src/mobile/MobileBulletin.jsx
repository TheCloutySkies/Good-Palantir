/**
 * The social platform on a phone: the same profiles, bulletins, groups,
 * albums, pals and activity feed as the desktop page, laid out in one column.
 */
import SocialView from '../features/social/SocialView'

export default function MobileBulletin() {
  return (
    <div className="mob-stack mob-social">
      <SocialView embedded ppn />
    </div>
  )
}
